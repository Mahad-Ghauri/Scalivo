import type { AddressInfo } from 'node:net';
import express from 'express';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { infraReady } from './infra.js';

const push = vi.hoisted(() => ({ pushToOwners: vi.fn(async (_businessId: string, _message: unknown) => 1) }));
vi.mock('../src/push/fcm.js', async (original) => ({ ...(await original<typeof import('../src/push/fcm.js')>()), ...push }));

const events = await import('../src/push/account-events.js');
const { sendLifecycleNotices } = await import('../src/billing/lifecycle.js');
const { createAdminRouter } = await import('../src/admin/routes.js');
const { signToken } = await import('../src/auth/jwt.js');
const { uploadImage } = await import('../src/images/service.js');
const { AdminAction } = await import('../src/models/AdminAction.js');
const { Booking } = await import('../src/models/Booking.js');
const { Business } = await import('../src/models/Business.js');
const { Review } = await import('../src/models/Review.js');
const { StoredImage } = await import('../src/models/StoredImage.js');
const { SubscriptionPayment } = await import('../src/models/SubscriptionPayment.js');
const { User } = await import('../src/models/User.js');
const { MemoryObjectStore, useObjectStore } = await import('../src/storage/index.js');

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
type Message = { title: string; body: string; channel: string; route?: string; kind?: string; collapseKey?: string };

/* ───────────────────────────── copy ───────────────────────────── */

describe('account push copy', () => {
  const tz = 'Asia/Karachi';
  // 19:30 UTC on 6 Jan is already 7 Jan in Karachi.
  const paidUntil = new Date('2027-01-06T19:30:00Z');

  it('dates and money follow the business, and repeats collapse', () => {
    const due = events.renewalDue({ businessId: 'b1', plan: 'pro', amountMinor: 699_900, paidUntil, timezone: tz });
    expect(due).toMatchObject({ title: 'Scalivo payment due 7 Jan', kind: 'billing.due', route: '/plan', channel: 'scalivo.account', collapseKey: 'renewal:b1' });
    expect(due.body).toContain('Rs 6,999 for your Pro plan');
    expect(events.renewalOverdue({ businessId: 'b1', plan: null, amountMinor: 399_900, paidUntil, timezone: tz }).body).toContain('not paid by 14 Jan');
  });

  it('says what an ended trial loses on Growth', () => {
    const { body } = events.trialEnded({ businessId: 'b1' });
    expect(body).toContain('up to 5 staff and 600 bookings a month');
    for (const feature of ['deposits', 'daily briefings', 'multi-service bookings']) expect(body).toContain(feature);
    expect(events.trialEnding({ businessId: 'b1', trialEndsAt: paidUntil, timezone: tz, days: 1 }).title).toBe('Your Pro trial ends tomorrow');
  });

  it('describes plan changes by Scalivo', () => {
    expect(events.planChanged({ from: 'growth', to: 'pro', trialEndsAt: undefined, timezone: tz }).body).toBe('Your plan is now Pro.');
    expect(events.planChanged({ from: 'growth', to: 'growth', trialEndsAt: null, timezone: tz }).body).toBe('Your Pro trial has ended.');
    expect(events.planChanged({ from: 'growth', to: 'growth', trialEndsAt: paidUntil, timezone: tz }).body).toBe('Your Pro trial now runs until 7 Jan.');
  });

  it('covers payments, refunds, listings, photos, access and reviews', () => {
    expect(events.paymentRecorded({ amountMinor: 399_900, paidUntil, timezone: tz }).body).toBe('Rs 3,999 received. Paid until 7 Jan. Thank you!');
    expect(events.paymentRecorded({ amountMinor: -100_000, paidUntil, timezone: tz })).toMatchObject({ kind: 'account.refund_recorded', body: 'Scalivo recorded a refund of Rs 1,000.' });
    expect(events.listingChanged({ removed: true, reason: 'Impersonating another salon' })).toMatchObject({ route: '/profile', kind: 'account.listing_removed' });
    expect(events.listingChanged({ removed: true, reason: 'Impersonating another salon' }).body).toContain('Impersonating another salon');
    expect(events.imageRemoved({ kind: 'logo', reason: 'Not their logo' })).toMatchObject({ route: '/photos', body: expect.stringMatching(/^Your logo was removed by Scalivo: Not their logo\./) });
    expect(events.accessRemoved({ businessName: 'Glow' })).not.toHaveProperty('route');
    expect(events.reviewHidden({ authorName: 'Zara', reason: 'Abusive' })).toMatchObject({ channel: 'scalivo.bookings', route: '/reviews', kind: 'review.hidden' });
    expect(events.allowanceReached({ businessId: 'b1', bookings: 480, allowance: 600, month: '2026-12', full: false })).toMatchObject({
      kind: 'allowance.approaching',
      body: '480 of 600 bookings used this month. Pro has no limit.',
    });
  });
});

/* ───────────────────────────── jobs and admin actions ───────────────────────────── */

const ready = await infraReady();

describe.skipIf(!ready)('account pushes', () => {
  const stamp = Date.now();
  /** Noon in Karachi, so every stage below falls in waking hours unless a test moves it. */
  const noon = new Date(new Date().setUTCHours(7, 0, 0, 0));
  const ids: string[] = [];

  const pushesFor = (id: string) =>
    (push.pushToOwners.mock.calls as unknown as [string, Message][]).filter(([b]) => b === id).map(([, m]) => m);

  const business = async (fields: Record<string, unknown> = {}, createdAt?: Date) => {
    const b = await Business.create({ slug: `acct-${stamp}-${ids.length}`, name: `Account ${ids.length}`, category: 'salon', ...fields });
    const id = String(b._id);
    ids.push(id);
    // Timestamps cannot be set through the model.
    if (createdAt) await Business.collection.updateOne({ _id: b._id }, { $set: { createdAt } });
    return id;
  };

  beforeEach(() => push.pushToOwners.mockClear());

  afterAll(async () => {
    useObjectStore(undefined);
    await Promise.all([
      Business.deleteMany({ _id: { $in: ids } }),
      Booking.deleteMany({ businessId: { $in: ids } }),
      Review.deleteMany({ businessId: { $in: ids } }),
      StoredImage.deleteMany({ businessId: { $in: ids } }),
      SubscriptionPayment.deleteMany({ businessId: { $in: ids } }),
      AdminAction.deleteMany({ businessId: { $in: ids } }),
      User.deleteMany({ email: new RegExp(`-${stamp}@example\\.test$`) }),
    ]);
    await mongoose.disconnect();
  });

  describe('trial', () => {
    // These businesses are also new and unfinished, so they get setup nudges too.
    const trialPushes = (id: string) => pushesFor(id).filter((m) => m.kind?.startsWith('trial.'));

    it('warns at 3 days and 1 day, announces the end, each once', async () => {
      const trialEndsAt = new Date(noon.getTime() + 2 * DAY + 6 * HOUR);
      const id = await business({ plan: 'growth', trialEndsAt });

      await sendLifecycleNotices(noon);
      await sendLifecycleNotices(noon);
      expect(trialPushes(id)).toEqual([expect.objectContaining({ title: 'Your Pro trial ends in 3 days', kind: 'trial.ending', route: '/plan' })]);

      await sendLifecycleNotices(new Date(noon.getTime() + DAY + 6 * HOUR));
      expect(trialPushes(id)[1]?.title).toBe('Your Pro trial ends tomorrow');

      await sendLifecycleNotices(new Date(noon.getTime() + 3 * DAY));
      await sendLifecycleNotices(new Date(noon.getTime() + 3 * DAY));
      expect(trialPushes(id).map((m) => m.kind)).toEqual(['trial.ending', 'trial.ending', 'trial.ended']);
    });

    it('warns again when the trial is extended', async () => {
      const id = await business({ plan: 'growth', trialEndsAt: new Date(noon.getTime() + 2 * DAY) });
      await sendLifecycleNotices(noon);
      await Business.updateOne({ _id: id }, { $set: { trialEndsAt: new Date(noon.getTime() + 2 * DAY + HOUR) } });
      await sendLifecycleNotices(noon);
      expect(trialPushes(id)).toHaveLength(2);
    });

    it('says nothing to a Pro business whose trial ends, or at night', async () => {
      const pro = await business({ plan: 'pro', trialEndsAt: new Date(noon.getTime() + 2 * DAY) });
      await sendLifecycleNotices(noon);
      expect(trialPushes(pro)).toEqual([]);

      const growth = await business({ plan: 'growth', trialEndsAt: new Date(noon.getTime() + 2 * DAY) });
      // 03:00 in Karachi: nothing, and nothing claimed, so the morning still sends it.
      await sendLifecycleNotices(new Date(noon.getTime() - 9 * HOUR));
      expect(trialPushes(growth)).toEqual([]);
      expect((await Business.findById(growth).lean())?.accountNotices?.trialThreeDays ?? null).toBeNull();
      await sendLifecycleNotices(noon);
      expect(trialPushes(growth)).toHaveLength(1);
    });
  });

  describe('booking allowance', () => {
    const bookings = (businessId: string, n: number) =>
      Booking.collection.insertMany(
        Array.from({ length: n }, () => ({
          businessId,
          clientId: 'c',
          staffId: 's',
          serviceId: 'v',
          startsAt: noon,
          durationMinutes: 30,
          status: 'confirmed',
          priceMinor: 1,
          source: 'web',
          createdAt: noon,
        })),
      );

    it('tells a Growth business at 80% and at 100%, once a month each', async () => {
      const id = await business({ plan: 'growth' });
      await bookings(id, 479);
      await sendLifecycleNotices(noon);
      expect(pushesFor(id)).toEqual([]);

      await bookings(id, 1);
      await sendLifecycleNotices(noon);
      await sendLifecycleNotices(noon);
      expect(pushesFor(id)).toEqual([expect.objectContaining({ kind: 'allowance.approaching', body: expect.stringContaining('480 of 600') })]);

      await bookings(id, 120);
      await sendLifecycleNotices(noon);
      await sendLifecycleNotices(noon);
      expect(pushesFor(id).map((m) => m.kind)).toEqual(['allowance.approaching', 'allowance.reached']);
    });

    it('sends only the 100% notice when it gets there first, and nothing on Pro or a trial', async () => {
      const jump = await business({ plan: 'growth' });
      const pro = await business({ plan: 'pro' });
      const trial = await business({ plan: 'growth', trialEndsAt: new Date(noon.getTime() + 10 * DAY) });
      await Promise.all([bookings(jump, 600), bookings(pro, 600), bookings(trial, 600)]);

      await sendLifecycleNotices(noon);
      await sendLifecycleNotices(noon);
      expect(pushesFor(jump).map((m) => m.kind)).toEqual(['allowance.reached']);
      expect(pushesFor(pro)).toEqual([]);
      expect(pushesFor(trial)).toEqual([]);
    });
  });

  describe('setup', () => {
    it('nudges an unfinished business on day 1 and day 3 with the next step', async () => {
      const id = await business({ plan: 'pro' }, new Date(noon.getTime() - 1.5 * DAY));
      await sendLifecycleNotices(noon);
      await sendLifecycleNotices(noon);
      expect(pushesFor(id)).toEqual([
        expect.objectContaining({ kind: 'setup.unfinished', route: '/setup', body: 'Next step: Add at least one service customers can book.' }),
      ]);

      await sendLifecycleNotices(new Date(noon.getTime() + 2 * DAY));
      expect(pushesFor(id)).toHaveLength(2);
      expect(pushesFor(id)[1]?.title).toBe('Finish setting up to take bookings');
    });

    it('leaves a business signed up over a week ago alone', async () => {
      const id = await business({ plan: 'pro' }, new Date(noon.getTime() - 10 * DAY));
      await sendLifecycleNotices(noon);
      expect(pushesFor(id)).toEqual([]);
    });
  });

  describe('admin actions', () => {
    let server: ReturnType<express.Express['listen']>;
    let base: string;
    const admin = signToken({ userId: 'account-pushes-admin', role: 'admin', businessIds: [] });

    const call = async (path: string, method: string, body: unknown) => {
      const res = await fetch(`${base}${path}`, {
        method,
        headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(10_000),
      });
      return res.status;
    };

    beforeAll(() => {
      const app = express();
      app.use('/admin', createAdminRouter());
      server = app.listen(0);
      base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    afterAll(() => server?.close());

    it('tells the owner about a plan change, a payment and a refund', async () => {
      const id = await business({ plan: 'growth' });
      expect(await call(`/admin/businesses/${id}/plan`, 'PUT', { plan: 'pro', trialEndsAt: null, reason: 'Paid yearly' })).toBe(200);
      const periodEnd = new Date('2027-01-06T19:30:00Z');
      const payment = (amountMinor: number, tx: string) => ({
        amountMinor,
        method: 'raast',
        transactionId: `${tx}-${stamp}`,
        receivedAt: new Date().toISOString(),
        periodStart: new Date().toISOString(),
        periodEnd: periodEnd.toISOString(),
      });
      expect(await call(`/admin/businesses/${id}/payments`, 'POST', payment(699_900, 'PAY'))).toBe(201);
      expect(await call(`/admin/businesses/${id}/payments`, 'POST', payment(-100_000, 'REF'))).toBe(201);

      expect(pushesFor(id)).toEqual([
        expect.objectContaining({ kind: 'account.plan_changed', body: 'Your plan is now Pro. Your Pro trial has ended.' }),
        expect.objectContaining({ kind: 'account.payment_recorded', body: 'Rs 6,999 received. Paid until 7 Jan. Thank you!' }),
        expect.objectContaining({ kind: 'account.refund_recorded' }),
      ]);
    });

    it('tells the owner when the listing is removed and restored, and when a review is hidden', async () => {
      const id = await business();
      await call(`/admin/businesses/${id}/listing`, 'PUT', { removed: true, reason: 'Impersonating another salon' });
      await call(`/admin/businesses/${id}/listing`, 'PUT', { removed: false, reason: 'Proof of ownership received' });
      const review = await Review.create({ businessId: id, authorName: 'Zara', rating: 1, comment: 'x' });
      expect(await call(`/admin/reviews/${review._id}/hide`, 'POST', { reason: 'Abusive language' })).toBe(204);

      expect(pushesFor(id).map((m) => [m.kind, m.route])).toEqual([
        ['account.listing_removed', '/profile'],
        ['account.listing_restored', '/profile'],
        ['review.hidden', '/reviews'],
      ]);
      expect(pushesFor(id)[0]?.body).toContain('Impersonating another salon');
    });

    it('tells the owner which photo was taken down', async () => {
      const store = new MemoryObjectStore();
      useObjectStore(store);
      const id = await business();
      const photo = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#aa6633' } }).jpeg().toBuffer();
      const logo = await uploadImage(store, { businessId: id, kind: 'logo' }, photo);
      expect(await call(`/admin/businesses/${id}/images/${logo.id}/takedown`, 'POST', { reason: 'Not their logo' })).toBe(204);
      expect(pushesFor(id)).toEqual([expect.objectContaining({ kind: 'account.image_removed', route: '/photos', body: expect.stringContaining('Your logo') })]);
    });

    it('tells the previous owner before their access is removed', async () => {
      const id = await business({ name: 'Glow Studio' });
      const previous = await User.create({ email: `prev-${stamp}@example.test`, passwordHash: 'x', role: 'owner', businessIds: [id] });
      let ownersAtPush: string[] = [];
      push.pushToOwners.mockImplementationOnce(async (businessId: string) => {
        ownersAtPush = (await User.find({ role: 'owner', businessIds: businessId }).lean()).map((u) => u.email);
        return 1;
      });

      expect(await call(`/admin/businesses/${id}/owner`, 'POST', { email: `next-${stamp}@example.test`, reason: 'Sold, letter on file' })).toBe(201);
      expect(pushesFor(id)).toEqual([expect.objectContaining({ kind: 'account.access_removed', body: expect.stringContaining('Glow Studio') })]);
      expect(ownersAtPush).toEqual([previous.email]);
    });
  });
});
