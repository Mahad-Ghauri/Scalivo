import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import express from 'express';
import mongoose from 'mongoose';
import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOOKING_STATUS,
  NOTIFICATION_KIND,
  SESSION_STATUS,
  type ClientLoyalty,
  type LoyaltySettings,
  type MessagingProvider,
  type SendResult,
} from '@scalivo/shared';

/**
 * Loyalty rewards (3.5): owner-only configuration and redemption, the derived
 * balance, the undo window, and "you've earned it" told exactly once.
 */

const pushes: { title: string; kind?: string | undefined; clientId?: string | undefined }[] = [];
vi.mock('../src/push/fcm.js', async (orig) => ({
  ...(await orig<typeof import('../src/push/fcm.js')>()),
  pushToOwners: vi.fn(async (_b: string, m: { title: string; kind?: string; clientId?: string }) => {
    pushes.push({ title: m.title, kind: m.kind, clientId: m.clientId });
    return 1;
  }),
}));

const { signToken } = await import('../src/auth/jwt.js');
const { createLoyaltyRouter } = await import('../src/loyalty/routes.js');
const { loyaltyPassFor } = await import('../src/loyalty/earned.js');
const { undoRedemption } = await import('../src/loyalty/service.js');
const { meView } = await import('../src/me/view.js');
const { mergeClients } = await import('../src/crm/merge.js');
const { describeRequest } = await import('../src/audit/activity.js');
const { Booking } = await import('../src/models/Booking.js');
const { Business } = await import('../src/models/Business.js');
const { Client } = await import('../src/models/Client.js');
const { ClientProfile } = await import('../src/models/ClientProfile.js');
const { LoyaltyEarned } = await import('../src/models/LoyaltyEarned.js');
const { LoyaltyRedemption } = await import('../src/models/LoyaltyRedemption.js');
const { LoyaltyReward } = await import('../src/models/LoyaltyReward.js');
const { Notification } = await import('../src/models/Notification.js');
const { wallClockToUtc, toBusinessLocal } = await import('../src/lib/time.js');
const { infraReady } = await import('./infra.js');

const TZ = 'Asia/Karachi';
const STAMP = `loyalty-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const PHONE = `92300${String(Date.now()).slice(-7)}`;
const DAY = 86_400_000;

class FakeProvider implements MessagingProvider {
  readonly name = 'fake';
  sent: string[] = [];
  async sendText(_s: string, _to: string, text: string): Promise<SendResult> {
    this.sent.push(text);
    return { providerMessageId: `${STAMP}-${this.sent.length}-${Math.random()}`, acceptedAt: new Date() };
  }
  async getSessionStatus() {
    return SESSION_STATUS.READY;
  }
  async startSession() {
    return { status: SESSION_STATUS.READY };
  }
  async getSessionQr() {
    return null;
  }
  async provisionSession() {
    return { sessionId: 'fake', status: SESSION_STATUS.READY };
  }
  async registerWebhook() {}
  async getSessionPhone() {
    return PHONE;
  }
  async resolveContactPhone() {
    return PHONE;
  }
  parseWebhook() {
    return [];
  }
}

const infraUp = await infraReady({ replicaSet: true });

describe.skipIf(!infraUp)('loyalty rewards', () => {
  let server: Server;
  let base: string;
  let businessId: string;
  let clientId: string;
  let owner: string;
  let provider: FakeProvider;
  /** 10:00 local tomorrow — inside waking hours whenever the suite runs. */
  let now: Date;

  const call = async (path: string, method = 'GET', body?: object, bearer: string | null = owner) =>
    fetch(`${base}/businesses/${businessId}${path}`, {
      method,
      headers: {
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(5000),
    });

  const addReward = async (name: string, pointsCost: number, extra: object = {}) => {
    const res = await call('/loyalty/rewards', 'POST', { name, pointsCost, ...extra });
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };

  const loyalty = async (id = clientId) =>
    (await (await call(`/clients/${id}/loyalty`)).json()) as ClientLoyalty;

  /** Completed spend in rupees; at the default rate Rs 100 = 1 point. */
  const setSpend = (rupees: number, id = clientId) =>
    ClientProfile.updateOne({ businessId, clientId: id }, { $set: { lifetimeSpendMinor: rupees * 100 } });

  const pass = () => loyaltyPassFor({ redis: {} as Redis, provider }, businessDoc(), now);
  let businessDocument: Awaited<ReturnType<typeof Business.findById>>;
  const businessDoc = () => businessDocument!;

  beforeAll(async () => {
    const tomorrow = toBusinessLocal(new Date(Date.now() + DAY), TZ).toISODate()!;
    now = wallClockToUtc(`${tomorrow}T10:00`, TZ);
    await LoyaltyEarned.syncIndexes();
    const business = await Business.create({
      name: 'Glow Loyalty',
      slug: STAMP,
      category: 'salon',
      timezone: TZ,
      'whatsapp.sessionId': `${STAMP}-session`,
    });
    businessId = String(business._id);
    businessDocument = business;
    owner = signToken({ userId: `${STAMP}-owner`, role: 'owner', businessIds: [businessId] });
    const client = await Client.create({ phone: PHONE, displayName: 'Ayesha Malik' });
    clientId = String(client._id);
    const app = express();
    app.use('/businesses', createLoyaltyRouter());
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    pushes.length = 0;
    provider = new FakeProvider();
    await Promise.all([
      LoyaltyReward.deleteMany({ businessId }),
      LoyaltyRedemption.deleteMany({ businessId }),
      LoyaltyEarned.deleteMany({ businessId }),
      Notification.deleteMany({ businessId }),
      Booking.deleteMany({ businessId }),
      ClientProfile.deleteMany({ businessId }),
      Business.updateOne({ _id: businessId }, { $set: { 'loyalty.pointsPer100': 1 } }),
    ]);
    businessDocument = await Business.findById(businessId);
    await ClientProfile.create({ businessId, clientId, totalVisits: 3, lifetimeSpendMinor: 0 });
  });

  afterAll(async () => {
    await Promise.all([
      LoyaltyReward.deleteMany({ businessId }),
      LoyaltyRedemption.deleteMany({ businessId }),
      LoyaltyEarned.deleteMany({ businessId }),
      Notification.deleteMany({ businessId }),
      Booking.deleteMany({ businessId }),
      ClientProfile.deleteMany({ businessId }),
      Client.deleteMany({ phone: { $in: [PHONE, `${PHONE}9`] } }),
      Business.deleteOne({ _id: businessId }),
    ]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.disconnect();
  });

  it('lets only the owner change rewards, the rate or redeem', async () => {
    const rewardId = await addReward('Free facial', 10);
    await setSpend(5000);
    const other = signToken({ userId: 'other', role: 'owner', businessIds: ['65a000000000000000000999'] });
    const staff = signToken({ userId: 'staff', role: 'staff', businessIds: [businessId] });
    const admin = signToken({ userId: 'admin', role: 'admin', businessIds: [] });
    const writes: [string, string, object | undefined][] = [
      ['/loyalty', 'PATCH', { pointsPer100: 2 }],
      ['/loyalty/rewards', 'POST', { name: 'X', pointsCost: 5 }],
      [`/loyalty/rewards/${rewardId}`, 'PATCH', { name: 'Y' }],
      [`/loyalty/rewards/${rewardId}`, 'DELETE', undefined],
      [`/clients/${clientId}/loyalty/redemptions`, 'POST', { rewardId }],
    ];
    for (const [path, method, body] of writes) {
      expect((await call(path, method, body, null)).status).toBe(401);
      expect((await call(path, method, body, other)).status).toBe(404);
      expect((await call(path, method, body, staff)).status).toBe(404);
      // Admins can read every tenant, but rewards are the owner's decision.
      expect((await call(path, method, body, admin)).status).toBe(403);
    }
    expect((await call('/loyalty', 'GET', undefined, staff)).status).toBe(404);
    expect((await call('/loyalty', 'GET', undefined, admin)).status).toBe(200);
    expect(await LoyaltyRedemption.countDocuments({ businessId })).toBe(0);
    expect((await LoyaltyReward.findById(rewardId))?.name).toBe('Free facial');
  });

  it('manages rewards and the rate, and validates both', async () => {
    const id = await addReward('Free facial', 500, { description: 'Any 60-minute facial' });
    await addReward('Manicure', 200);
    let settings = (await (await call('/loyalty')).json()) as LoyaltySettings;
    expect(settings.pointsPer100).toBe(1);
    expect(settings.rewards.map((r) => [r.name, r.pointsCost])).toEqual([
      ['Manicure', 200],
      ['Free facial', 500],
    ]);
    expect((await call('/loyalty/rewards', 'POST', { name: '', pointsCost: 5 })).status).toBe(400);
    expect((await call('/loyalty/rewards', 'POST', { name: 'X', pointsCost: 0 })).status).toBe(400);
    expect((await call('/loyalty/rewards', 'POST', { name: 'X', pointsCost: 1.5 })).status).toBe(400);
    expect((await call('/loyalty', 'PATCH', { pointsPer100: 0 })).status).toBe(400);
    expect((await call('/loyalty', 'PATCH', { pointsPer100: 101 })).status).toBe(400);

    const patched = await call(`/loyalty/rewards/${id}`, 'PATCH', { active: false, description: null });
    expect(await patched.json()).toMatchObject({ active: false, description: null, name: 'Free facial' });
    settings = (await (await call('/loyalty', 'PATCH', { pointsPer100: 5 })).json()) as LoyaltySettings;
    expect(settings.pointsPer100).toBe(5);

    expect((await call(`/loyalty/rewards/${id}`, 'DELETE')).status).toBe(204);
    expect((await call(`/loyalty/rewards/${id}`, 'DELETE')).status).toBe(404);
    expect((await call('/loyalty/rewards/not-an-id', 'PATCH', { name: 'Z' })).status).toBe(404);
  });

  it('derives the balance from spend and the rate, minus redemptions', async () => {
    const rewardId = await addReward('Free facial', 30);
    await setSpend(5_099);
    expect(await loyalty()).toMatchObject({ pointsPer100: 1, earned: 50, redeemed: 0, balance: 50 });

    const res = await call(`/clients/${clientId}/loyalty/redemptions`, 'POST', { rewardId });
    expect(res.status).toBe(201);
    const after = ((await res.json()) as { loyalty: ClientLoyalty }).loyalty;
    expect(after).toMatchObject({ earned: 50, redeemed: 30, balance: 20 });
    expect(after.rewards[0]).toMatchObject({ name: 'Free facial', affordable: false });
    expect(after.redemptions[0]).toMatchObject({ rewardName: 'Free facial', points: 30, undoable: true });

    await Business.updateOne({ _id: businessId }, { $set: { 'loyalty.pointsPer100': 3 } });
    expect(await loyalty()).toMatchObject({ earned: 152, redeemed: 30, balance: 122 });
    // Lowering the rate below what was redeemed never shows a negative balance.
    await setSpend(1000);
    await Business.updateOne({ _id: businessId }, { $set: { 'loyalty.pointsPer100': 1 } });
    expect(await loyalty()).toMatchObject({ earned: 10, redeemed: 30, balance: 0 });
    expect((await call('/clients/65a000000000000000000001/loyalty')).status).toBe(404);
  });

  it('refuses redemptions the balance cannot cover, even when tapped twice at once', async () => {
    const rewardId = await addReward('Free facial', 30);
    const off = await addReward('Retired', 1, { active: false });
    await setSpend(4_500);
    const redeem = (body: object) => call(`/clients/${clientId}/loyalty/redemptions`, 'POST', body);

    const both = await Promise.all([redeem({ rewardId }), redeem({ rewardId })]);
    expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await loyalty()).toMatchObject({ redeemed: 30, balance: 15 });

    const again = await redeem({ rewardId });
    expect(again.status).toBe(409);
    expect(await again.json()).toMatchObject({ reason: 'insufficient_points' });
    expect((await redeem({ rewardId: off })).status).toBe(409);
    expect((await redeem({ rewardId: '65a000000000000000000001' })).status).toBe(404);
    expect((await redeem({})).status).toBe(400);

    // The visit it is redeemed at must be this customer's.
    const stranger = await Booking.create({
      businessId,
      clientId: '65a000000000000000000002',
      staffId: 's',
      serviceId: 'x',
      startsAt: now,
      durationMinutes: 30,
      priceMinor: 100,
      source: 'owner',
      status: BOOKING_STATUS.COMPLETED,
    });
    await setSpend(10_000);
    expect((await redeem({ rewardId, bookingId: String(stranger._id) })).status).toBe(400);
    expect(await LoyaltyRedemption.countDocuments({ businessId, undoneAt: null })).toBe(1);
  });

  it('undoes a redemption within 24 hours, once', async () => {
    const rewardId = await addReward('Free facial', 30);
    await setSpend(5_000);
    const res = await call(`/clients/${clientId}/loyalty/redemptions`, 'POST', { rewardId });
    const { redemption } = (await res.json()) as { redemption: { id: string } };
    const path = `/clients/${clientId}/loyalty/redemptions/${redemption.id}`;

    const staff = signToken({ userId: 'staff', role: 'staff', businessIds: [businessId] });
    expect((await call(path, 'DELETE', undefined, staff)).status).toBe(404);

    const undone = await call(path, 'DELETE');
    expect(undone.status).toBe(200);
    const view = ((await undone.json()) as { loyalty: ClientLoyalty }).loyalty;
    expect(view).toMatchObject({ redeemed: 0, balance: 50 });
    expect(view.redemptions[0]).toMatchObject({ undoable: false });
    expect(view.redemptions[0]!.undoneAt).not.toBeNull();
    expect(await (await call(path, 'DELETE')).json()).toMatchObject({ reason: 'already_undone' });

    const second = await call(`/clients/${clientId}/loyalty/redemptions`, 'POST', { rewardId });
    const id = ((await second.json()) as { redemption: { id: string } }).redemption.id;
    const late = await undoRedemption({
      businessId,
      clientId,
      redemptionId: id,
      undoneBy: 'owner',
      now: new Date(Date.now() + 25 * 60 * 60 * 1000),
    });
    expect(late).toEqual({ ok: false, reason: 'too_late' });
    expect(await loyalty()).toMatchObject({ redeemed: 30 });
  });

  it('tells the customer and the owner once when a reward becomes affordable', async () => {
    const facial = await addReward('Free facial', 50);
    await addReward('Spa day', 500);
    await setSpend(6_000);
    await Booking.create({
      businessId,
      clientId,
      staffId: 's',
      serviceId: 'x',
      startsAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
      durationMinutes: 30,
      priceMinor: 600_000,
      source: 'owner',
      status: BOOKING_STATUS.COMPLETED,
      completedAt: new Date(now.getTime() - 60 * 60 * 1000),
    });

    await pass();
    expect(provider.sent).toHaveLength(1);
    expect(provider.sent[0]).toContain('Good news, Ayesha!');
    expect(provider.sent[0]).toContain('Free facial');
    expect(provider.sent[0]).not.toContain('Spa day');
    expect(pushes).toEqual([{ title: 'Ayesha Malik earned Free facial', kind: 'loyalty.earned', clientId }]);
    expect(await Notification.countDocuments({ businessId, kind: NOTIFICATION_KIND.LOYALTY_REWARD })).toBe(1);

    await pass();
    expect(provider.sent).toHaveLength(1);
    expect(pushes).toHaveLength(1);

    // Redeeming opens the next cycle: earning it again is news again.
    await call(`/clients/${clientId}/loyalty/redemptions`, 'POST', { rewardId: facial });
    await pass();
    expect(provider.sent).toHaveLength(1);
    await setSpend(11_000);
    await pass();
    expect(provider.sent).toHaveLength(2);
    expect(pushes).toHaveLength(2);

    // Outside waking hours nothing is claimed; it waits for the morning.
    await setSpend(60_000);
    const night = wallClockToUtc(`${toBusinessLocal(now, TZ).toISODate()!}T23:30`, TZ);
    await loyaltyPassFor({ redis: {} as Redis, provider }, businessDoc(), night);
    expect(await LoyaltyEarned.countDocuments({ businessId })).toBe(2);
  });

  it('still tells the owner, but not the customer, after STOP', async () => {
    await addReward('Free facial', 10);
    await setSpend(5_000);
    await ClientProfile.updateOne({ businessId, clientId }, { $set: { marketingOptOut: true } });
    await Booking.create({
      businessId,
      clientId,
      staffId: 's',
      serviceId: 'x',
      startsAt: new Date(now.getTime() - 2 * 60 * 60 * 1000),
      durationMinutes: 30,
      priceMinor: 100,
      source: 'owner',
      status: BOOKING_STATUS.COMPLETED,
      completedAt: new Date(now.getTime() - 60 * 60 * 1000),
    });
    await pass();
    expect(provider.sent).toHaveLength(0);
    expect(pushes).toHaveLength(1);
    expect((await LoyaltyEarned.findOne({ businessId }))?.message).toBe('opted_out');
  });

  it('shows the balance, the rewards and the next one on the customer page', async () => {
    const facial = await addReward('Free facial', 30, { description: 'Any facial' });
    await addReward('Spa day', 100);
    await addReward('Hidden', 1, { active: false });
    await setSpend(5_000);
    await call(`/clients/${clientId}/loyalty/redemptions`, 'POST', { rewardId: facial });

    const view = await meView(businessId, clientId);
    expect(view!.loyalty).toMatchObject({
      points: 20,
      pointsPer100: 1,
      rewards: [
        { name: 'Free facial', pointsCost: 30, description: 'Any facial' },
        { name: 'Spa day', pointsCost: 100, description: null },
      ],
      nextReward: { name: 'Free facial', pointsCost: 30, pointsToGo: 10 },
    });
    expect(JSON.stringify(view!.loyalty)).not.toContain(facial);
  });

  it('carries redemptions over when duplicate customers are merged', async () => {
    const rewardId = await addReward('Free facial', 10);
    const dup = await Client.create({ phone: `${PHONE}9`, displayName: 'Ayesha (2)' });
    const dupId = String(dup._id);
    await ClientProfile.create({ businessId, clientId: dupId, imported: { visits: 1, spendMinor: 2_000_00, importedAt: new Date() } });
    await ClientProfile.updateOne({ businessId, clientId: dupId }, { $set: { lifetimeSpendMinor: 2_000_00 } });
    expect((await call(`/clients/${dupId}/loyalty/redemptions`, 'POST', { rewardId })).status).toBe(201);

    expect(await mergeClients(businessId, clientId, dupId)).toMatchObject({ loyaltyRedemptions: 1 });
    expect(await loyalty()).toMatchObject({ earned: 20, redeemed: 10, balance: 10 });
  });

  it('records loyalty changes in the activity log', () => {
    const id = '65a000000000000000000001';
    const biz = '65a000000000000000000002';
    expect(describeRequest('POST', `/${biz}/clients/${id}/loyalty/redemptions`)?.action).toBe('Redeemed a loyalty reward');
    expect(describeRequest('DELETE', `/${biz}/clients/${id}/loyalty/redemptions/${id}`)?.action).toBe(
      'Undid a loyalty redemption',
    );
    expect(describeRequest('POST', `/${biz}/loyalty/rewards`)?.action).toBe('Added a loyalty reward');
    expect(describeRequest('PATCH', `/${biz}/loyalty`)?.action).toBe('Changed the loyalty points rate');
  });
});
