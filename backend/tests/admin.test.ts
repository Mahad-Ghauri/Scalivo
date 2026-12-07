import type { AddressInfo } from 'node:net';
import express from 'express';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAdminRouter } from '../src/admin/routes.js';
import { signToken } from '../src/auth/jwt.js';
import { createBusinessRouter } from '../src/businesses/routes.js';
import { AdminAction } from '../src/models/AdminAction.js';
import { Business } from '../src/models/Business.js';
import { Review } from '../src/models/Review.js';
import { SubscriptionPayment } from '../src/models/SubscriptionPayment.js';
import { User } from '../src/models/User.js';
import { infraReady } from './infra.js';

const DAY = 24 * 60 * 60 * 1000;
const ready = await infraReady();

describe.skipIf(!ready)('admin API', () => {
  const stamp = Date.now();
  let base: string;
  let server: ReturnType<express.Express['listen']>;
  let businessId: string;
  let otherId: string;
  let adminUserId: string;
  let admin: string;
  let owner: string;

  const call = async (
    path: string,
    { method = 'GET', body, token = admin }: { method?: string; body?: unknown; token?: string | null } = {},
  ) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
  };

  const payment = (overrides: Record<string, unknown> = {}) => ({
    amountMinor: 399_900,
    method: 'raast',
    transactionId: `TX-${stamp}-${Math.random().toString(36).slice(2)}`,
    receivedAt: new Date().toISOString(),
    periodStart: new Date().toISOString(),
    periodEnd: new Date(Date.now() + 30 * DAY).toISOString(),
    ...overrides,
  });

  beforeAll(async () => {
    const [b, o] = await Business.create([
      {
        slug: `admin-a-${stamp}`,
        name: `Admin Test Salon ${stamp}`,
        category: 'salon',
        city: 'Multan',
        plan: 'growth',
        trialEndsAt: new Date(Date.now() + 3 * DAY),
        published: true,
        whatsapp: { sessionId: `admin-a-${stamp}`, status: 'disconnected' },
      },
      {
        slug: `admin-b-${stamp}`,
        name: `Admin Other Clinic ${stamp}`,
        category: 'clinic',
        plan: 'pro',
        paidUntil: new Date(Date.now() - 2 * DAY),
        whatsapp: { sessionId: `admin-b-${stamp}`, status: 'ready' },
      },
    ]);
    businessId = String(b!._id);
    otherId = String(o!._id);
    await Promise.all([Business.syncIndexes(), SubscriptionPayment.syncIndexes()]);
    const [adminUser] = await User.create([
      { email: `admin-${stamp}@example.test`, passwordHash: 'x', role: 'admin', businessIds: [] },
      { email: `owner-${stamp}@example.test`, passwordHash: 'x', role: 'owner', name: 'Owner A', businessIds: [businessId] },
    ]);
    adminUserId = String(adminUser!._id);
    admin = signToken({ userId: adminUserId, role: 'admin', businessIds: [] });
    owner = signToken({ userId: 'admin-test-owner', role: 'owner', businessIds: [businessId] });

    const app = express();
    app.use('/admin', createAdminRouter());
    app.use('/businesses', createBusinessRouter({} as never));
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    await AdminAction.deleteMany({ businessId: { $in: [businessId, otherId] } });
  });

  afterAll(async () => {
    server?.close();
    const ids = [businessId, otherId];
    await Promise.all([
      Business.deleteMany({ _id: { $in: ids } }),
      SubscriptionPayment.deleteMany({ businessId: { $in: ids } }),
      AdminAction.deleteMany({ businessId: { $in: ids } }),
      Review.deleteMany({ businessId: { $in: ids } }),
      User.deleteMany({ email: { $in: [`admin-${stamp}@example.test`, `owner-${stamp}@example.test`] } }),
    ]);
    await mongoose.disconnect();
  });

  describe('access', () => {
    it.each([
      ['no token', null],
      ['an owner', 'owner'],
      ['staff', 'staff'],
    ])('hides every route from %s', async (_label, who) => {
      const token =
        who === 'owner' ? owner : who === 'staff' ? signToken({ userId: 's', role: 'staff', businessIds: [businessId] }) : null;
      const expected = token ? 404 : 401;
      for (const path of ['/admin/overview', '/admin/businesses', `/admin/businesses/${businessId}`, '/admin/actions']) {
        expect((await call(path, { token })).status, path).toBe(expected);
      }
      expect((await call(`/admin/businesses/${businessId}/plan`, { method: 'PUT', token, body: { plan: 'pro', reason: 'free upgrade' } })).status).toBe(expected);
      expect((await Business.findById(businessId).lean())?.plan).toBe('growth');
    });

    it('404s a malformed or unknown business id', async () => {
      expect((await call('/admin/businesses/not-an-id')).status).toBe(404);
      expect((await call(`/admin/businesses/${new mongoose.Types.ObjectId()}`)).status).toBe(404);
    });
  });

  describe('businesses', () => {
    it('lists with owner, plan and WhatsApp status', async () => {
      const r = await call(`/admin/businesses?q=${encodeURIComponent(`Admin Test Salon ${stamp}`)}`);
      expect(r.status).toBe(200);
      expect(r.json.total).toBe(1);
      expect((r.json.businesses as unknown[])[0]).toMatchObject({
        id: businessId,
        plan: 'growth',
        whatsappStatus: 'disconnected',
        published: true,
        owner: { email: `owner-${stamp}@example.test`, name: 'Owner A' },
      });
    });

    it.each([
      ['whatsapp_down', 'a', 'b'],
      ['trial_ending', 'a', 'b'],
      ['overdue', 'b', 'a'],
      ['in_grace', 'b', 'a'],
    ])('filters by %s', async (filter, included, excluded) => {
      const r = await call(`/admin/businesses?filter=${filter}&q=${stamp}`);
      const ids = (r.json.businesses as { id: string }[]).map((b) => b.id);
      const id = (which: string) => (which === 'a' ? businessId : otherId);
      expect(ids).toContain(id(included));
      expect(ids).not.toContain(id(excluded));
    });

    it('filters renewals due in the next 5 days, and shows the renewal fields', async () => {
      const paidUntil = new Date(Date.now() + 3 * DAY);
      await Business.updateOne(
        { _id: businessId },
        { $set: { paidUntil, 'renewalReminders.due': paidUntil, 'whatsapp.phone': '923001234567' } },
      );
      try {
        const r = await call(`/admin/businesses?filter=renewal_due&q=${stamp}`);
        const rows = r.json.businesses as Record<string, unknown>[];
        expect(rows.map((b) => b.id)).toEqual([businessId]);
        expect(rows[0]).toMatchObject({
          whatsappPhone: '923001234567',
          renewalReminders: { due: paidUntil.toISOString(), grace: null },
        });

        const detail = await call(`/admin/businesses/${businessId}`);
        // No payment recorded for it, so the Growth list price.
        expect(detail.json.renewal).toEqual({ amountMinor: 399_900 });
      } finally {
        await Business.updateOne(
          { _id: businessId },
          { $set: { paidUntil: null, renewalReminders: { due: null, grace: null }, 'whatsapp.phone': null } },
        );
      }
    });

    it('treats the search text literally', async () => {
      const r = await call(`/admin/businesses?q=${encodeURIComponent('.*')}`);
      expect(r.status).toBe(200);
      expect(r.json.total).toBe(0);
    });

    it('rejects an unknown filter', async () => {
      expect((await call('/admin/businesses?filter=everything')).status).toBe(400);
    });

    it('shows one business with its plan, payments and actions', async () => {
      const r = await call(`/admin/businesses/${businessId}`);
      expect(r.status).toBe(200);
      expect(r.json.business).toMatchObject({ id: businessId });
      expect(r.json.plan).toMatchObject({ plan: 'growth' });
      expect(Array.isArray(r.json.payments)).toBe(true);
      expect(Array.isArray(r.json.actions)).toBe(true);
      // No paid period yet: nothing to renew.
      expect(r.json.renewal).toBeNull();
      expect(r.json.business).toMatchObject({ whatsappPhone: null, renewalReminders: { due: null, grace: null } });
    });

    it('counts what needs attention', async () => {
      const r = await call('/admin/overview');
      expect(r.status).toBe(200);
      for (const key of ['businesses', 'whatsappDown', 'trialsEnding', 'overdue', 'lowReviewsThisWeek', 'renewalsDue', 'inGrace']) {
        expect(typeof r.json[key]).toBe('number');
      }
      expect(r.json.whatsappDown as number).toBeGreaterThanOrEqual(1);
      expect(r.json.inGrace as number).toBeGreaterThanOrEqual(1);
    });
  });

  describe('plan changes', () => {
    const path = () => `/admin/businesses/${businessId}/plan`;

    it('changes the plan, ends the trial, and records who and why', async () => {
      const r = await call(path(), { method: 'PUT', body: { plan: 'pro', trialEndsAt: null, reason: 'Paid by Raast, TX 123' } });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ plan: 'pro', effectivePlan: 'pro', trialEndsAt: null });
      const action = await AdminAction.findOne({ businessId, action: 'plan.change' }).lean();
      expect(action).toMatchObject({ adminId: adminUserId, reason: 'Paid by Raast, TX 123' });
      expect(action?.detail).toMatchObject({ plan: { from: 'growth', to: 'pro' } });
      await Business.updateOne({ _id: businessId }, { $set: { plan: 'growth', trialEndsAt: new Date(Date.now() + 3 * DAY) } });
    });

    it('leaves the trial alone when trialEndsAt is omitted', async () => {
      const before = (await Business.findById(businessId).lean())!.trialEndsAt!.getTime();
      await call(path(), { method: 'PUT', body: { plan: 'growth', reason: 'No change to the trial' } });
      expect((await Business.findById(businessId).lean())?.trialEndsAt?.getTime()).toBe(before);
    });

    it.each([
      [{ plan: 'pro' }],
      [{ plan: 'pro', reason: 'x' }],
      [{ plan: 'enterprise', reason: 'Paid in full' }],
      [{ plan: 'pro', reason: 'Paid in full', extra: true }],
      [{ plan: 'pro', reason: 'Paid in full', trialEndsAt: 'tomorrow' }],
    ])('rejects %j', async (body) => {
      const r = await call(path(), { method: 'PUT', body });
      expect(r.status).toBe(400);
      expect(r.json.fields).toBeTypeOf('object');
      expect(await AdminAction.countDocuments({ businessId })).toBe(0);
    });
  });

  describe('payments', () => {
    it('records a payment, moves paid-until forward, and logs it', async () => {
      const body = payment();
      const r = await call(`/admin/businesses/${businessId}/payments`, { method: 'POST', body });
      expect(r.status).toBe(201);
      expect(r.json).toMatchObject({ businessId, amountMinor: 399_900, method: 'raast', recordedBy: adminUserId });
      const stored = await Business.findById(businessId).lean();
      expect(stored?.paidUntil?.toISOString()).toBe(body.periodEnd);
      expect(await AdminAction.countDocuments({ businessId, action: 'payment.record' })).toBe(1);
    });

    it('never moves paid-until backwards', async () => {
      const later = (await Business.findById(businessId).lean())!.paidUntil!;
      await call(`/admin/businesses/${businessId}/payments`, {
        method: 'POST',
        body: payment({ periodStart: new Date(Date.now() - 60 * DAY).toISOString(), periodEnd: new Date(Date.now() - 30 * DAY).toISOString() }),
      });
      expect((await Business.findById(businessId).lean())?.paidUntil?.getTime()).toBe(later.getTime());
    });

    it('records a refund as a negative amount without touching paid-until', async () => {
      const before = (await Business.findById(businessId).lean())!.paidUntil!.getTime();
      const r = await call(`/admin/businesses/${businessId}/payments`, {
        method: 'POST',
        body: payment({ amountMinor: -100_000, periodEnd: new Date(Date.now() + 90 * DAY).toISOString(), note: 'Pro rata refund' }),
      });
      expect(r.status).toBe(201);
      expect((await Business.findById(businessId).lean())?.paidUntil?.getTime()).toBe(before);
      expect(await AdminAction.countDocuments({ businessId, action: 'payment.refund' })).toBe(1);
    });

    it('refuses the same transaction twice', async () => {
      const body = payment();
      expect((await call(`/admin/businesses/${businessId}/payments`, { method: 'POST', body })).status).toBe(201);
      const again = await call(`/admin/businesses/${businessId}/payments`, { method: 'POST', body });
      expect(again.status).toBe(409);
      expect(again.json.fields).toMatchObject({ transactionId: expect.any(String) });
    });

    it.each([
      ['a zero amount', { amountMinor: 0 }],
      ['an unknown method', { method: 'cheque' }],
      ['a period that ends before it starts', { periodEnd: new Date(Date.now() - DAY).toISOString() }],
      ['a payment dated next week', { receivedAt: new Date(Date.now() + 7 * DAY).toISOString() }],
      ['a fractional amount', { amountMinor: 1.5 }],
    ])('rejects %s', async (_label, overrides) => {
      expect((await call(`/admin/businesses/${businessId}/payments`, { method: 'POST', body: payment(overrides) })).status).toBe(400);
    });

    it('lists payments newest first with the business name', async () => {
      const r = await call('/admin/payments');
      expect(r.status).toBe(200);
      const ours = (r.json.payments as { businessId: string; businessName: string }[]).filter((p) => p.businessId === businessId);
      expect(ours.length).toBeGreaterThan(0);
      expect(ours[0]!.businessName).toBe(`Admin Test Salon ${stamp}`);
    });
  });

  describe('listing moderation', () => {
    const path = () => `/admin/businesses/${businessId}/listing`;
    const ownerPublish = () =>
      fetch(`${base}/businesses/${businessId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${owner}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ published: true }),
      });

    it('takes a listing down and stops the owner republishing it', async () => {
      expect((await call(path(), { method: 'PUT', body: { removed: true, reason: 'Impersonates another salon' } })).status).toBe(204);
      const stored = await Business.findById(businessId).lean();
      expect(stored?.published).toBe(false);
      expect(stored?.listingRemoved?.reason).toBe('Impersonates another salon');
      const refused = await ownerPublish();
      expect(refused.status).toBe(409);
      expect(((await refused.json()) as { error: string }).error).toBe('listing removed by Scalivo');
      expect(await AdminAction.countDocuments({ businessId, action: 'listing.remove' })).toBe(1);
    });

    it('restores it without publishing on the owner’s behalf', async () => {
      expect((await call(path(), { method: 'PUT', body: { removed: false, reason: 'Owner verified identity' } })).status).toBe(204);
      const stored = await Business.findById(businessId).lean();
      expect(stored?.listingRemoved).toBeNull();
      expect(stored?.published).toBe(false);
    });

    it('requires a reason', async () => {
      expect((await call(path(), { method: 'PUT', body: { removed: true } })).status).toBe(400);
    });
  });

  describe('review moderation', () => {
    let reviewId: string;

    beforeAll(async () => {
      const review = await Review.create({ businessId, authorName: 'Troll', rating: 1, comment: 'abusive text', published: true });
      reviewId = String(review._id);
    });

    it('lists low ratings by default', async () => {
      const r = await call('/admin/reviews');
      expect(r.status).toBe(200);
      expect((r.json.reviews as { id: string }[]).some((x) => x.id === reviewId)).toBe(true);
    });

    it('hides a review with a reason and keeps it hidden from the low list', async () => {
      expect((await call(`/admin/reviews/${reviewId}/hide`, { method: 'POST', body: { reason: 'Abusive language' } })).status).toBe(204);
      const stored = await Review.findById(reviewId).lean();
      expect(stored?.published).toBe(false);
      expect(stored?.hiddenByAdmin?.reason).toBe('Abusive language');
      const low = await call('/admin/reviews');
      expect((low.json.reviews as { id: string }[]).some((x) => x.id === reviewId)).toBe(false);
      const hidden = await call('/admin/reviews?filter=hidden');
      expect((hidden.json.reviews as { id: string }[]).some((x) => x.id === reviewId)).toBe(true);
    });

    it('404s an unknown review', async () => {
      expect((await call(`/admin/reviews/${new mongoose.Types.ObjectId()}/hide`, { method: 'POST', body: { reason: 'Abusive language' } })).status).toBe(404);
    });
  });

  describe('audit log', () => {
    it('lists actions with the admin’s email and the business name', async () => {
      await call(`/admin/businesses/${businessId}/plan`, { method: 'PUT', body: { plan: 'growth', reason: 'Audit log check' } });
      const r = await call(`/admin/actions?businessId=${businessId}`);
      expect(r.status).toBe(200);
      expect((r.json.actions as unknown[])[0]).toMatchObject({
        action: 'plan.change',
        reason: 'Audit log check',
        adminEmail: `admin-${stamp}@example.test`,
        businessName: `Admin Test Salon ${stamp}`,
      });
    });
  });
});
