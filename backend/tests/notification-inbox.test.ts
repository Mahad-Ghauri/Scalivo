import type { AddressInfo } from 'node:net';
import express from 'express';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { infraReady } from './infra.js';

const { pushToOwners, PUSH_CHANNEL } = await import('../src/push/fcm.js');
const { createInboxRouter } = await import('../src/push/inbox.js');
const { signToken } = await import('../src/auth/jwt.js');
const { OwnerNotification, INBOX_RETENTION_DAYS } = await import('../src/models/OwnerNotification.js');
const { User } = await import('../src/models/User.js');

const ready = await infraReady();

/** What the inbox routes answer, loosely: each test reads the fields its route returns. */
interface Body {
  notifications: { id: string; title: string; read: boolean }[];
  nextBefore: string | null;
  unread: number;
  updated: number;
}

describe.skipIf(!ready)('notification inbox', () => {
  const stamp = Date.now();
  const oid = () => new mongoose.Types.ObjectId().toHexString();
  const shop = oid();
  const other = oid();
  const alice = oid();
  const bob = oid();
  const mallory = oid();
  let base = '';
  let server: ReturnType<express.Express['listen']>;

  const token = (userId: string, businessIds: string[]) => signToken({ userId, role: 'owner', businessIds });
  const call = async (userId: string, businessIds: string[], path: string, init: RequestInit = {}) => {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${token(userId, businessIds)}`, 'Content-Type': 'application/json' },
    });
    return { status: res.status, body: (await res.json()) as Body };
  };
  const asAlice = (path: string, init?: RequestInit) => call(alice, [shop], path, init);
  const asBob = (path: string, init?: RequestInit) => call(bob, [shop], path, init);

  beforeAll(async () => {
    const app = express();
    app.use('/businesses', createInboxRouter());
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    await OwnerNotification.init();
  });

  afterAll(async () => {
    server?.close();
    await OwnerNotification.deleteMany({ businessId: { $in: [shop, other] } });
    await User.deleteMany({ email: new RegExp(`-${stamp}@example\\.test$`) });
    await mongoose.disconnect();
  });

  it('stores a push even when nobody has a device registered', async () => {
    const reached = await pushToOwners(shop, {
      title: 'New booking',
      body: 'Ayesha booked a haircut',
      channel: PUSH_CHANNEL.BOOKINGS,
      route: '/appointment',
      kind: 'booking.created',
      bookingId: 'b'.repeat(24),
      startsAt: new Date('2026-12-09T10:00:00Z'),
    });
    expect(reached).toBe(0);
    const row = await OwnerNotification.findOne({ businessId: shop, kind: 'booking.created' }).lean();
    expect(row).toMatchObject({ title: 'New booking', channel: 'scalivo.bookings', route: '/appointment', bookingId: 'b'.repeat(24), readBy: [] });
    expect(row?.startsAt?.toISOString()).toBe('2026-12-09T10:00:00.000Z');
  });

  it('stores it once per push, not once per owner, when Firebase is not configured', async () => {
    await User.create([
      { email: `a-${stamp}@example.test`, passwordHash: 'x', name: 'A', role: 'owner', businessIds: [shop], fcmTokens: ['token-a'] },
      { email: `b-${stamp}@example.test`, passwordHash: 'x', name: 'B', role: 'owner', businessIds: [shop], fcmTokens: ['token-b'] },
    ]);
    const reached = await pushToOwners(shop, { title: 'WhatsApp is down', body: 'Reconnect', channel: PUSH_CHANNEL.SESSION_HEALTH, kind: 'session.down', route: '/qr' });
    expect(reached).toBe(0);
    expect(await OwnerNotification.countDocuments({ businessId: shop, kind: 'session.down' })).toBe(1);
  });

  it('never throws when the inbox write fails, and still attempts the push', async () => {
    const create = vi.spyOn(OwnerNotification, 'create').mockRejectedValueOnce(new Error('mongo down') as never);
    const find = vi.spyOn(User, 'find');
    await expect(pushToOwners(shop, { title: 't', body: 'b', channel: PUSH_CHANNEL.ACCOUNT, kind: 'lost' })).resolves.toBe(0);
    expect(find).toHaveBeenCalledWith(expect.objectContaining({ businessIds: shop }), expect.anything());
    expect(await OwnerNotification.countDocuments({ businessId: shop, kind: 'lost' })).toBe(0);
    create.mockRestore();
    find.mockRestore();
  });

  it('keeps notifications for 90 days', async () => {
    const indexes = await OwnerNotification.collection.indexes();
    expect(indexes.find((i) => i.key.createdAt === 1)?.expireAfterSeconds).toBe(INBOX_RETENTION_DAYS * 86_400);
  });

  it('pages newest first with a cursor', async () => {
    await OwnerNotification.deleteMany({ businessId: shop });
    for (let i = 0; i < 5; i++) {
      await pushToOwners(shop, { title: `n${i}`, body: 'x', channel: PUSH_CHANNEL.BOOKINGS, kind: 'booking.created' });
    }
    const first = await asAlice(`/businesses/${shop}/notifications?limit=2`);
    expect(first.status).toBe(200);
    expect(first.body.notifications.map((n: { title: string }) => n.title)).toEqual(['n4', 'n3']);
    expect(first.body.unread).toBe(5);
    expect(first.body.notifications[0]).toMatchObject({ read: false, channel: 'scalivo.bookings', route: null, createdAt: expect.any(String) });

    const second = await asAlice(`/businesses/${shop}/notifications?limit=2&before=${first.body.nextBefore}`);
    expect(second.body.notifications.map((n: { title: string }) => n.title)).toEqual(['n2', 'n1']);
    const last = await asAlice(`/businesses/${shop}/notifications?limit=2&before=${second.body.nextBefore}`);
    expect(last.body.notifications.map((n: { title: string }) => n.title)).toEqual(['n0']);
    expect(last.body.nextBefore).toBeNull();

    expect((await asAlice(`/businesses/${shop}/notifications?before=nope`)).status).toBe(400);
  });

  it('read state is per user', async () => {
    const { body } = await asAlice(`/businesses/${shop}/notifications`);
    const [newest, next] = body.notifications as { id: string }[];

    const marked = await asAlice(`/businesses/${shop}/notifications/read`, { method: 'POST', body: JSON.stringify({ ids: [newest!.id, next!.id] }) });
    expect(marked.body).toEqual({ updated: 2, unread: 3 });
    // Twice is not an error.
    expect((await asAlice(`/businesses/${shop}/notifications/read`, { method: 'POST', body: JSON.stringify({ ids: [newest!.id] }) })).body).toEqual({ updated: 0, unread: 3 });

    expect((await asAlice(`/businesses/${shop}/notifications/unread-count`)).body).toEqual({ unread: 3 });
    expect((await asBob(`/businesses/${shop}/notifications/unread-count`)).body).toEqual({ unread: 5 });

    const unreadOnly = await asAlice(`/businesses/${shop}/notifications?unread=true`);
    expect(unreadOnly.body.notifications.map((n: { title: string }) => n.title)).toEqual(['n2', 'n1', 'n0']);

    expect((await asBob(`/businesses/${shop}/notifications/read`, { method: 'POST', body: JSON.stringify({ all: true }) })).body).toEqual({ updated: 5, unread: 0 });
    expect((await asAlice(`/businesses/${shop}/notifications/unread-count`)).body).toEqual({ unread: 3 });
  });

  it('rejects a malformed mark-read request', async () => {
    for (const body of [{}, { ids: [] }, { ids: ['nope'] }, { all: false }, { ids: [oid()], all: true }]) {
      expect((await asAlice(`/businesses/${shop}/notifications/read`, { method: 'POST', body: JSON.stringify(body) })).status).toBe(400);
    }
  });

  it('keeps businesses apart', async () => {
    await pushToOwners(other, { title: 'theirs', body: 'x', channel: PUSH_CHANNEL.BOOKINGS });
    const theirs = await OwnerNotification.findOne({ businessId: other }).lean();

    // Not their business: 404 on every route.
    expect((await call(mallory, [other], `/businesses/${shop}/notifications`)).status).toBe(404);
    expect((await call(mallory, [other], `/businesses/${shop}/notifications/unread-count`)).status).toBe(404);
    expect((await call(mallory, [other], `/businesses/${shop}/notifications/read`, { method: 'POST', body: JSON.stringify({ all: true }) })).status).toBe(404);

    // Another business's id, sent to your own business, matches nothing.
    const cross = await asAlice(`/businesses/${shop}/notifications/read`, { method: 'POST', body: JSON.stringify({ ids: [String(theirs!._id)] }) });
    expect(cross.body.updated).toBe(0);
    expect((await OwnerNotification.findById(theirs!._id).lean())?.readBy).toEqual([]);
    expect((await asAlice(`/businesses/${shop}/notifications`)).body.notifications.some((n: { title: string }) => n.title === 'theirs')).toBe(false);

    expect((await fetch(`${base}/businesses/${shop}/notifications`)).status).toBe(401);
  });
});
