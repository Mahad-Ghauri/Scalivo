import type { AddressInfo } from 'node:net';
import express from 'express';
import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  CAMPAIGN_AUDIENCE,
  PLAN,
  PLANS,
  PLAN_FEATURE,
  SESSION_STATUS,
  TRIAL_DAYS,
  effectivePlan,
  planFor,
  planIncludes,
  type MessagingProvider,
  type PlanFeature,
  type SendResult,
} from '@scalivo/shared';
import { signToken } from '../src/auth/jwt.js';
import { createBillingRouter } from '../src/billing/routes.js';
import { monthBounds } from '../src/billing/plan.js';
import { createCatalogRouter } from '../src/catalog/routes.js';
import { createRetentionRouter } from '../src/retention/routes.js';
import { createCalendarFeedRouter, createExportRouter } from '../src/export/routes.js';
import { createAuditRouter } from '../src/audit/routes.js';
import { createGrowRouter } from '../src/grow/routes.js';
import { createBookingRouter } from '../src/bookings/routes.js';
import { createCalendarRouter } from '../src/calendar/routes.js';
import { createPublicRouter } from '../src/public/routes.js';
import { getBusinessBySlug, isBoosted } from '../src/public/profiles.js';
import { contextFor } from '../src/bookings/availability.js';
import { createSequence } from '../src/bookings/sequence.js';
import { Booking } from '../src/models/Booking.js';
import { Business } from '../src/models/Business.js';
import { Campaign } from '../src/models/Campaign.js';
import { Client } from '../src/models/Client.js';
import { ClientProfile } from '../src/models/ClientProfile.js';
import { Service } from '../src/models/Service.js';
import { Staff } from '../src/models/Staff.js';
import { SlotOccupancy } from '../src/models/SlotOccupancy.js';
import { infraReady } from './infra.js';

/**
 * Subscription plans (shared/constants/plans.ts).
 *
 * Two halves: the pure rules every client shares, then each gate on the real
 * routes against real Mongo and Redis. Each gate is tested from both sides:
 * Growth is refused, and Pro, a running trial and a pre-plans business are not.
 * A gate that only ever says no would pass half of these and break the product.
 */

const DAY = 86_400_000;
const NOW = new Date('2026-12-05T10:00:00Z');

/* ─────────────────────────────── pure rules ─────────────────────────────── */

describe('plan rules', () => {
  it('treats a business with no plan as Pro (it predates plans)', () => {
    expect(effectivePlan({ plan: null }, NOW)).toBe(PLAN.PRO);
    expect(effectivePlan({}, NOW)).toBe(PLAN.PRO);
    expect(effectivePlan(null, NOW)).toBe(PLAN.PRO);
    expect(effectivePlan(undefined, NOW)).toBe(PLAN.PRO);
  });

  it('gives Pro during a trial and the stored plan after it', () => {
    const growth = { plan: PLAN.GROWTH };
    expect(effectivePlan({ ...growth, trialEndsAt: new Date(NOW.getTime() + 1) }, NOW)).toBe(PLAN.PRO);
    expect(effectivePlan({ ...growth, trialEndsAt: NOW }, NOW)).toBe(PLAN.GROWTH); // ends AT the instant
    expect(effectivePlan({ ...growth, trialEndsAt: new Date(NOW.getTime() - 1) }, NOW)).toBe(PLAN.GROWTH);
    expect(effectivePlan({ ...growth, trialEndsAt: null }, NOW)).toBe(PLAN.GROWTH);
  });

  it('accepts an ISO string for the trial end (as JSON delivers it)', () => {
    const later = new Date(NOW.getTime() + DAY).toISOString();
    expect(effectivePlan({ plan: PLAN.GROWTH, trialEndsAt: later }, NOW)).toBe(PLAN.PRO);
  });

  it('keeps Pro as Pro with or without a trial', () => {
    expect(effectivePlan({ plan: PLAN.PRO, trialEndsAt: null }, NOW)).toBe(PLAN.PRO);
    expect(effectivePlan({ plan: PLAN.PRO, trialEndsAt: new Date(0) }, NOW)).toBe(PLAN.PRO);
  });

  it('gives Pro every feature Growth has, and more', () => {
    for (const feature of Object.values(PLAN_FEATURE) as PlanFeature[]) {
      if (PLANS.growth.features[feature]) expect(PLANS.pro.features[feature]).toBe(true);
      expect(PLANS.pro.features[feature]).toBe(true);
    }
    expect(Object.values(PLANS.growth.features).some((on) => !on)).toBe(true);
  });

  it('has limits that only ever go up from Growth to Pro', () => {
    const more = (a: number | null, b: number | null) => b === null || (a !== null && b >= a);
    expect(more(PLANS.growth.maxStaff, PLANS.pro.maxStaff)).toBe(true);
    expect(more(PLANS.growth.monthlyBookings, PLANS.pro.monthlyBookings)).toBe(true);
    expect(PLANS.pro.monthlyCampaignMessages).toBeGreaterThan(PLANS.growth.monthlyCampaignMessages);
  });

  it('prices match what was agreed, and yearly is cheaper per month', () => {
    expect(PLANS.growth.priceMonthlyMinor).toBe(399_900);
    expect(PLANS.growth.priceYearlyMonthlyMinor).toBe(350_000);
    expect(PLANS.pro.priceMonthlyMinor).toBe(699_900);
    for (const plan of Object.values(PLANS))
      expect(plan.priceYearlyMonthlyMinor).toBeLessThan(plan.priceMonthlyMinor);
  });

  it('names Pro as the plan for every gated feature', () => {
    for (const feature of Object.values(PLAN_FEATURE) as PlanFeature[])
      expect(planFor(feature)).toBe(PLAN.PRO);
  });

  it('answers planIncludes from the effective plan', () => {
    expect(planIncludes({ plan: PLAN.GROWTH }, PLAN_FEATURE.DEPOSITS, NOW)).toBe(false);
    expect(
      planIncludes({ plan: PLAN.GROWTH, trialEndsAt: new Date(NOW.getTime() + DAY) }, PLAN_FEATURE.DEPOSITS, NOW),
    ).toBe(true);
    expect(planIncludes({ plan: null }, PLAN_FEATURE.DEPOSITS, NOW)).toBe(true);
  });

  it('counts the month in the business zone, not UTC', () => {
    // 1 Dec 00:30 in Karachi is still 30 Nov in UTC.
    const early = new Date('2026-11-30T19:30:00Z');
    const { label, start, end } = monthBounds('Asia/Karachi', early);
    expect(label).toBe('2026-12');
    expect(start.toISOString()).toBe('2026-11-30T19:00:00.000Z');
    expect(end.toISOString()).toBe('2026-12-31T19:00:00.000Z');
    expect(monthBounds('UTC', early).label).toBe('2026-11');
  });
});

/* ───────────────────────── deposits, at booking time ───────────────────────── */

describe('deposits follow the plan at booking time', () => {
  const business = {
    timezone: 'Asia/Karachi',
    slotIncrementMinutes: 15,
    minNoticeMinutes: 60,
    bookingHorizonDays: 30,
    bookingConfigRevision: 0,
  };
  const service = {
    durationMinutes: 45,
    bufferMinutes: 0,
    requiresOwnerApproval: false,
    approvalWindowMinutes: 30,
    priceMinor: 500_000,
    depositRequired: true,
    depositAmountMinor: 100_000,
  };

  it('charges a deposit on Pro and on a business that predates plans', () => {
    expect(contextFor({ ...business, plan: 'pro' }, service).depositMinor).toBe(100_000);
    expect(contextFor({ ...business, plan: null }, service).depositMinor).toBe(100_000);
    expect(contextFor(business, service).depositMinor).toBe(100_000);
  });

  it('charges nothing on Growth, even if the service still asks for one', () => {
    expect(contextFor({ ...business, plan: 'growth', trialEndsAt: null }, service).depositMinor).toBeNull();
  });

  it('charges during a Growth trial', () => {
    const trial = new Date(Date.now() + DAY);
    expect(contextFor({ ...business, plan: 'growth', trialEndsAt: trial }, service).depositMinor).toBe(100_000);
  });
});

/* ─────────────────────────────── the routes ─────────────────────────────── */

class FakeProvider implements MessagingProvider {
  readonly name = 'fake';
  sent: { to: string; text: string }[] = [];
  async sendText(_sessionId: string, to: string, text: string): Promise<SendResult> {
    this.sent.push({ to, text });
    return { providerMessageId: `plan-${this.sent.length}`, acceptedAt: new Date() };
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
    return { sessionId: 'fake-session', status: SESSION_STATUS.READY };
  }
  async registerWebhook() {
    /* unused */
  }
  async getSessionPhone() {
    return '923001112222';
  }
  async resolveContactPhone() {
    return null;
  }
  parseWebhook() {
    return [];
  }
}

const ready = await infraReady({ replicaSet: true, redis: true });

describe.skipIf(!ready)('plan gates on the API', () => {
  const SLUG = `plans-${Date.now()}`;
  const OTHER_SLUG = `plans-other-${Date.now()}`;
  let redis: Redis;
  let base: string;
  let server: ReturnType<express.Express['listen']>;
  let businessId: string;
  let otherId: string;
  let owner: string;
  let otherOwner: string;
  const admin = signToken({ userId: 'plans-admin', role: 'admin', businessIds: [] });
  const made: string[] = [];

  const call = async (
    path: string,
    { method = 'GET', body, token = owner }: { method?: string; body?: unknown; token?: string | null } = {},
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
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      /* not JSON (iCal, PDF) */
    }
    return { status: res.status, json, text };
  };

  const setPlan = (plan: 'growth' | 'pro' | null, trialEndsAt: Date | null = null) =>
    Business.updateOne({ _id: businessId }, { $set: { plan, trialEndsAt } });

  /** A business on each footing the gates must treat as allowed. */
  const ALLOWED: [string, () => Promise<unknown>][] = [
    ['Pro', () => setPlan('pro')],
    ['a running trial', () => setPlan('growth', new Date(Date.now() + DAY))],
    ['a business that predates plans', () => setPlan(null)],
  ];

  const expectPlanRequired = (
    r: { status: number; json: Record<string, unknown> },
    feature: PlanFeature,
  ) => {
    expect(r.status).toBe(402);
    expect(r.json).toMatchObject({ reason: 'plan_required', feature, requiredPlan: 'pro' });
    expect(typeof r.json.error).toBe('string');
  };

  beforeAll(async () => {
    redis = new Redis(process.env.REDIS_URL!, { db: 14 });
    const provider = new FakeProvider();
    const [b, o] = await Business.create([
      {
        slug: SLUG,
        name: 'Plans Salon',
        category: 'salon',
        timezone: 'Asia/Karachi',
        published: true,
        whatsapp: { sessionId: 'plans-session' },
      },
      { slug: OTHER_SLUG, name: 'Other Salon', category: 'salon', plan: 'pro' },
    ]);
    businessId = String(b!._id);
    otherId = String(o!._id);
    await Business.syncIndexes();
    owner = signToken({ userId: 'plans-owner', role: 'owner', businessIds: [businessId] });
    otherOwner = signToken({ userId: 'other-owner', role: 'owner', businessIds: [otherId] });

    const app = express();
    app.use('/businesses', createCatalogRouter());
    app.use('/businesses', createAuditRouter());
    app.use('/businesses', createGrowRouter());
    app.use('/businesses', createRetentionRouter({ redis, provider }));
    app.use('/businesses', createBookingRouter(redis, provider));
    app.use('/businesses', createCalendarRouter(redis, provider));
    app.use('/businesses', createExportRouter());
    app.use(createBillingRouter());
    app.use('/public', createPublicRouter(redis, provider));
    app.use('/public', createCalendarFeedRouter(redis));
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.close();
    const ids = [businessId, otherId];
    await Promise.all([
      Business.deleteMany({ _id: { $in: ids } }),
      Booking.deleteMany({ businessId: { $in: ids } }),
      Campaign.deleteMany({ businessId: { $in: ids } }),
      Service.deleteMany({ businessId: { $in: ids } }),
      Staff.deleteMany({ businessId: { $in: ids } }),
      ClientProfile.deleteMany({ businessId: { $in: ids } }),
      Client.deleteMany({ _id: { $in: made } }),
      SlotOccupancy.deleteMany({ businessId: { $in: ids } }),
    ]);
    await redis.flushdb();
    redis.disconnect();
    await mongoose.disconnect();
  });

  beforeEach(async () => {
    await redis.flushdb();
    await setPlan('growth');
    await Business.updateOne(
      { _id: businessId },
      { $set: { 'boost.until': null, 'calendarFeed.tokenHash': null, published: true } },
    );
    await Promise.all([
      Booking.deleteMany({ businessId }),
      Campaign.deleteMany({ businessId }),
      Service.deleteMany({ businessId }),
      Staff.deleteMany({ businessId }),
      ClientProfile.deleteMany({ businessId }),
      SlotOccupancy.deleteMany({ businessId }),
    ]);
  });

  /* ── plan summary ── */

  describe('GET /businesses/:id/plan', () => {
    it('reports the stored and effective plan, limits and usage', async () => {
      await setPlan('growth', new Date(Date.now() + 3 * DAY));
      const r = await call(`/businesses/${businessId}/plan`);
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({
        plan: 'growth',
        effectivePlan: 'pro',
        trialActive: true,
        usage: { bookings: 0, campaignMessages: 0, activeStaff: 0 },
        overBookingAllowance: false,
      });
      expect((r.json.limits as { name: string }).name).toBe('Pro');
    });

    it('is tenant-scoped: another owner gets 404', async () => {
      expect((await call(`/businesses/${businessId}/plan`, { token: otherOwner })).status).toBe(404);
      expect((await call(`/businesses/${businessId}/plan`, { token: null })).status).toBe(401);
    });

    it('counts only this month\'s bookings and campaign messages, in the business zone', async () => {
      const { start } = monthBounds('Asia/Karachi');
      const row = (createdAt: Date) => ({ businessId, createdAt, startsAt: createdAt });
      await Booking.collection.insertMany([
        row(new Date(start.getTime() + 1000)),
        row(new Date(start.getTime() + 2000)),
        row(new Date(start.getTime() - 1000)), // last month
      ]);
      await Campaign.collection.insertMany([
        { businessId, recipients: 40, createdAt: new Date(start.getTime() + 1000) },
        { businessId, recipients: 7, createdAt: new Date(start.getTime() + 2000) },
        { businessId, recipients: 999, createdAt: new Date(start.getTime() - 1000) },
        { businessId: otherId, recipients: 999, createdAt: new Date(start.getTime() + 1000) },
      ]);
      const r = await call(`/businesses/${businessId}/plan`);
      expect(r.json.usage).toMatchObject({ bookings: 2, campaignMessages: 47 });
    });

    it('flags the soft booking allowance once it is passed, and never on Pro', async () => {
      const { start } = monthBounds('Asia/Karachi');
      const at = new Date(start.getTime() + 1000);
      await Booking.collection.insertMany(
        Array.from({ length: PLANS.growth.monthlyBookings! + 1 }, () => ({ businessId, createdAt: at })),
      );
      expect((await call(`/businesses/${businessId}/plan`)).json.overBookingAllowance).toBe(true);
      await setPlan('pro');
      expect((await call(`/businesses/${businessId}/plan`)).json.overBookingAllowance).toBe(false);
    });

    it('does not flag exactly at the allowance', async () => {
      const { start } = monthBounds('Asia/Karachi');
      const at = new Date(start.getTime() + 1000);
      await Booking.collection.insertMany(
        Array.from({ length: PLANS.growth.monthlyBookings! }, () => ({ businessId, createdAt: at })),
      );
      expect((await call(`/businesses/${businessId}/plan`)).json.overBookingAllowance).toBe(false);
    });
  });

  /* ── admin plan change ── */

  describe('PUT /admin/businesses/:id/plan', () => {
    const path = () => `/admin/businesses/${businessId}/plan`;

    it('lets an admin change the plan and end a trial', async () => {
      await setPlan('growth', new Date(Date.now() + DAY));
      const r = await call(path(), { method: 'PUT', token: admin, body: { plan: 'pro', trialEndsAt: null } });
      expect(r.status).toBe(200);
      expect(r.json).toMatchObject({ plan: 'pro', effectivePlan: 'pro', trialEndsAt: null });
      const stored = await Business.findById(businessId).lean();
      expect(stored?.plan).toBe('pro');
      expect(stored?.planUpdatedAt).toBeInstanceOf(Date);
    });

    it('leaves the trial alone when trialEndsAt is omitted', async () => {
      const trial = new Date(Date.now() + 5 * DAY);
      await setPlan('growth', trial);
      await call(path(), { method: 'PUT', token: admin, body: { plan: 'growth' } });
      expect((await Business.findById(businessId).lean())?.trialEndsAt?.getTime()).toBe(trial.getTime());
    });

    it('refuses an owner, even for their own business (no free upgrades)', async () => {
      const r = await call(path(), { method: 'PUT', body: { plan: 'pro' } });
      expect(r.status).toBe(404);
      expect((await Business.findById(businessId).lean())?.plan).toBe('growth');
    });

    it.each([
      [{ plan: 'enterprise' }],
      [{ plan: 'pro', extra: true }],
      [{ plan: 'pro', trialEndsAt: 'tomorrow' }],
      [{}],
    ])('rejects a bad body %j', async (body) => {
      expect((await call(path(), { method: 'PUT', token: admin, body })).status).toBe(400);
    });

    it('404s an unknown or malformed business id', async () => {
      const unknown = new mongoose.Types.ObjectId().toString();
      expect(
        (await call(`/admin/businesses/${unknown}/plan`, { method: 'PUT', token: admin, body: { plan: 'pro' } })).status,
      ).toBe(404);
      expect(
        (await call('/admin/businesses/not-an-id/plan', { method: 'PUT', token: admin, body: { plan: 'pro' } })).status,
      ).toBe(404);
    });
  });

  /* ── staff cap ── */

  describe('staff cap', () => {
    const addStaff = (name: string) =>
      call(`/businesses/${businessId}/staff`, { method: 'POST', body: { name } });

    it(`allows ${PLANS.growth.maxStaff} active staff on Growth and refuses the next`, async () => {
      for (let i = 0; i < PLANS.growth.maxStaff!; i++) expect((await addStaff(`S${i}`)).status).toBe(201);
      const r = await addStaff('One too many');
      expect(r.status).toBe(402);
      expect(r.json).toMatchObject({ reason: 'plan_limit', limit: 'staff', requiredPlan: 'pro' });
      expect(await Staff.countDocuments({ businessId })).toBe(PLANS.growth.maxStaff);
    });

    it('frees a place when someone is deactivated', async () => {
      const ids: string[] = [];
      for (let i = 0; i < PLANS.growth.maxStaff!; i++) ids.push(String((await addStaff(`S${i}`)).json._id));
      expect((await call(`/businesses/${businessId}/staff/${ids[0]}`, { method: 'DELETE' })).status).toBeLessThan(300);
      expect((await addStaff('Replacement')).status).toBe(201);
    });

    it('refuses reactivation at the cap, allows it below, and allows other edits at the cap', async () => {
      const ids: string[] = [];
      for (let i = 0; i < PLANS.growth.maxStaff!; i++) ids.push(String((await addStaff(`S${i}`)).json._id));
      await call(`/businesses/${businessId}/staff/${ids[0]}`, { method: 'DELETE' });
      expect((await addStaff('Replacement')).status).toBe(201);

      const reactivate = await call(`/businesses/${businessId}/staff/${ids[0]}`, {
        method: 'PATCH',
        body: { active: true },
      });
      expect(reactivate.status).toBe(402);

      // Renaming an active member at the cap is not adding anyone.
      const rename = await call(`/businesses/${businessId}/staff/${ids[1]}`, {
        method: 'PATCH',
        body: { name: 'Renamed' },
      });
      expect(rename.status).toBe(200);

      // Re-saving an already-active member as active is fine too.
      const same = await call(`/businesses/${businessId}/staff/${ids[1]}`, {
        method: 'PATCH',
        body: { active: true },
      });
      expect(same.status).toBe(200);
    });

    it('cannot be beaten by adding staff concurrently', async () => {
      for (let i = 0; i < PLANS.growth.maxStaff! - 1; i++) await addStaff(`S${i}`);
      const results = await Promise.all(Array.from({ length: 4 }, (_, i) => addStaff(`Race ${i}`)));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 402)).toHaveLength(3);
      expect(await Staff.countDocuments({ businessId, active: true })).toBe(PLANS.growth.maxStaff);
    });

    it.each(ALLOWED)('has no cap on %s', async (_label, apply) => {
      await apply();
      for (let i = 0; i < PLANS.growth.maxStaff! + 2; i++) expect((await addStaff(`S${i}`)).status).toBe(201);
    });
  });

  /* ── deposits (configuration) ── */

  describe('deposit settings', () => {
    const service = (extra: object = {}) => ({
      name: 'Hydrafacial',
      durationMinutes: 45,
      priceMinor: 500_000,
      ...extra,
    });

    it('refuses to create a service with a deposit on Growth', async () => {
      const r = await call(`/businesses/${businessId}/services`, {
        method: 'POST',
        body: service({ depositRequired: true, depositAmountMinor: 100_000 }),
      });
      expectPlanRequired(r, 'deposits');
      expect(await Service.countDocuments({ businessId })).toBe(0);
    });

    it('creates a service without a deposit on Growth', async () => {
      expect((await call(`/businesses/${businessId}/services`, { method: 'POST', body: service() })).status).toBe(201);
    });

    it('refuses to switch a deposit on, but allows switching it off, on Growth', async () => {
      const created = await Service.create({
        businessId,
        ...service({ depositRequired: true, depositAmountMinor: 100_000 }),
      });
      const path = `/businesses/${businessId}/services/${created._id}`;
      expectPlanRequired(await call(path, { method: 'PATCH', body: { depositRequired: true } }), 'deposits');
      expect((await call(path, { method: 'PATCH', body: { depositRequired: false } })).status).toBe(200);
      expect((await Service.findById(created._id).lean())?.depositRequired).toBe(false);
    });

    it.each(ALLOWED)('allows deposits on %s', async (_label, apply) => {
      await apply();
      const r = await call(`/businesses/${businessId}/services`, {
        method: 'POST',
        body: service({ depositRequired: true, depositAmountMinor: 100_000 }),
      });
      expect(r.status).toBe(201);
    });
  });

  /* ── public profile reflects the plan ── */

  describe('public profile', () => {
    beforeEach(async () => {
      await Service.create({
        businessId,
        name: 'Hydrafacial',
        durationMinutes: 45,
        priceMinor: 500_000,
        depositRequired: true,
        depositAmountMinor: 100_000,
      });
    });

    it('on Growth shows no deposit and no multi-treatment visits', async () => {
      const profile = await getBusinessBySlug(SLUG);
      expect(profile?.multiTreatmentVisits).toBe(false);
      expect(profile?.services[0]).toMatchObject({ depositRequired: false, depositAmountMinor: null });
    });

    it.each(ALLOWED)('on %s shows both', async (_label, apply) => {
      await apply();
      const profile = await getBusinessBySlug(SLUG);
      expect(profile?.multiTreatmentVisits).toBe(true);
      expect(profile?.services[0]).toMatchObject({ depositRequired: true, depositAmountMinor: 100_000 });
    });

    it('never exposes the plan itself', async () => {
      const profile = (await getBusinessBySlug(SLUG)) as unknown as Record<string, unknown>;
      expect(profile.plan).toBeUndefined();
      expect(profile.trialEndsAt).toBeUndefined();
    });
  });

  /* ── multi-treatment visits ── */

  describe('multi-treatment visits', () => {
    const steps = () => [
      { serviceId: new mongoose.Types.ObjectId().toString(), staffId: new mongoose.Types.ObjectId().toString() },
      { serviceId: new mongoose.Types.ObjectId().toString(), staffId: new mongoose.Types.ObjectId().toString() },
    ];
    const date = '2030-01-15';

    it('refuses owner availability on Growth', async () => {
      expectPlanRequired(
        await call(`/businesses/${businessId}/sequences/availability`, { method: 'POST', body: { date, steps: steps() } }),
        'sequences',
      );
    });

    it.each(ALLOWED)('allows owner availability on %s', async (_label, apply) => {
      await apply();
      const r = await call(`/businesses/${businessId}/sequences/availability`, {
        method: 'POST',
        body: { date, steps: steps() },
      });
      expect(r.status).toBe(200);
    });

    it('refuses a walk-in with extra treatments on Growth, and creates nothing', async () => {
      const [first, second] = steps();
      const r = await call(`/businesses/${businessId}/walk-ins`, {
        method: 'POST',
        body: {
          serviceId: first!.serviceId,
          staffId: first!.staffId,
          startsAt: '2030-01-15T10:00:00+05:00',
          name: 'Walk In',
          additionalServices: [second],
        },
      });
      expectPlanRequired(r, 'sequences');
      expect(await Booking.countDocuments({ businessId })).toBe(0);
    });

    it('tells a customer plainly on the public page, without mentioning plans', async () => {
      const r = await call(`/public/businesses/${SLUG}/sequences/availability`, {
        method: 'POST',
        token: null,
        body: { date, steps: steps() },
      });
      expect(r.status).toBe(409);
      expect(r.json.reason).toBe('sequences_unavailable');
      expect(String(r.json.error).toLowerCase()).not.toMatch(/plan|upgrade|pro\b|growth/);
    });

    it('refuses a public multi-treatment booking on Growth before checking anything else', async () => {
      const r = await call(`/public/businesses/${SLUG}/sequences`, {
        method: 'POST',
        token: null,
        body: {
          name: 'Customer',
          phone: '+923001234567',
          verificationProof: 'x'.repeat(32),
          startsAt: '2030-01-15T10:00:00+05:00',
          steps: steps(),
          requestId: 'a'.repeat(32),
        },
      });
      expect(r.status).toBe(409);
      expect(r.json.reason).toBe('sequences_unavailable');
    });

    /**
     * The backstop under every channel. Built so the SAME request succeeds when
     * the plan allows it, which is what proves the plan is the only reason it
     * fails on Growth (a request that failed for any reason would prove nothing).
     */
    async function directSequence() {
      const [svcA, svcB] = await Service.create([
        { businessId, name: 'A', durationMinutes: 30, priceMinor: 1000 },
        { businessId, name: 'B', durationMinutes: 30, priceMinor: 1000 },
      ]);
      const member = await Staff.create({
        businessId,
        name: 'Ayesha',
        serviceIds: [String(svcA!._id), String(svcB!._id)],
        workingHours: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
          dayOfWeek,
          opensAt: '00:00',
          closesAt: '23:45',
        })),
      });
      const client = await Client.create({
        phone: `9230088${String(made.length).padStart(5, '0')}`,
        displayName: 'Direct',
      });
      made.push(String(client._id));
      // Two days out, on the 15-minute grid: inside notice and horizon.
      const startsAt = new Date(Math.ceil((Date.now() + 2 * DAY) / 900_000) * 900_000);
      return createSequence(redis, {
        businessId,
        clientId: String(client._id),
        startsAt,
        source: 'owner',
        steps: [
          { serviceId: String(svcA!._id), staffId: String(member._id) },
          { serviceId: String(svcB!._id), staffId: String(member._id) },
        ],
      });
    }

    it('cannot be booked on Growth even by calling the booking code directly', async () => {
      const result = await directSequence();
      expect(result.ok).toBe(false);
      expect(await Booking.countDocuments({ businessId })).toBe(0);
    });

    it.each(ALLOWED)('the same direct booking succeeds on %s', async (_label, apply) => {
      await apply();
      const result = await directSequence();
      expect(result.ok).toBe(true);
      expect(await Booking.countDocuments({ businessId })).toBe(2);
    });
  });

  /* ── campaign message cap ── */

  describe('campaign message cap', () => {
    let serviceId: string;
    const send = () =>
      call(`/businesses/${businessId}/retention/campaigns`, {
        method: 'POST',
        body: { audience: CAMPAIGN_AUDIENCE.LAPSED, message: 'We miss you, book this week for a free add-on.' },
      });

    async function lapsed(count: number) {
      const ago = (days: number) => new Date(Date.now() - days * DAY);
      for (let i = 0; i < count; i++) {
        const client = await Client.create({
          phone: `9230077${String(made.length).padStart(5, '0')}`,
          lids: [`17700077${String(made.length).padStart(5, '0')}@lid`],
          displayName: `Lapsed ${i}`,
        });
        made.push(String(client._id));
        await ClientProfile.create({
          businessId,
          clientId: String(client._id),
          totalVisits: 4,
          lifetimeSpendMinor: 3_200_000,
          firstVisitAt: ago(210),
          lastVisitAt: ago(120),
          lastBookingAt: ago(120),
          serviceCounts: new Map([[serviceId, 4]]),
        });
      }
    }

    /** This month's usage, as if earlier campaigns had already gone out. */
    const used = (recipients: number) =>
      Campaign.collection.insertOne({
        businessId,
        recipients,
        audience: CAMPAIGN_AUDIENCE.LAPSED,
        status: 'completed',
        message: 'earlier',
        createdAt: new Date(),
      });

    beforeEach(async () => {
      await Client.deleteMany({ _id: { $in: made } });
      made.length = 0;
      serviceId = String(
        (await Service.create({ businessId, name: 'Facial', durationMinutes: 30, priceMinor: 1000 }))._id,
      );
    });

    it('sends when the group fits in what is left', async () => {
      await lapsed(3);
      await used(PLANS.growth.monthlyCampaignMessages - 3);
      const r = await send();
      expect(r.status).toBe(201);
      expect(r.json.recipients).toBe(3);
    });

    it('refuses the whole campaign when the group is bigger than what is left', async () => {
      await lapsed(3);
      await used(PLANS.growth.monthlyCampaignMessages - 2);
      const r = await send();
      expect(r.status).toBe(402);
      expect(r.json).toMatchObject({ reason: 'plan_limit', limit: 'campaignMessages' });
      expect(String(r.json.error)).toContain('2 campaign messages are left');
      expect(await Campaign.countDocuments({ businessId })).toBe(1); // only the seeded one
    });

    it('says the allowance is used up when nothing is left', async () => {
      await lapsed(1);
      await used(PLANS.growth.monthlyCampaignMessages);
      const r = await send();
      expect(r.status).toBe(402);
      expect(String(r.json.error)).toContain('used this month');
    });

    it('ignores last month\'s campaigns', async () => {
      await lapsed(2);
      const { start } = monthBounds('Asia/Karachi');
      await Campaign.collection.insertOne({
        businessId,
        recipients: PLANS.growth.monthlyCampaignMessages,
        createdAt: new Date(start.getTime() - 1000),
      });
      expect((await send()).status).toBe(201);
    });

    it('allows the bigger Pro allowance', async () => {
      await setPlan('pro');
      await lapsed(2);
      await used(PLANS.growth.monthlyCampaignMessages + 100);
      expect((await send()).status).toBe(201);
    });

    it('lets only one of two simultaneous campaigns use the last of the allowance', async () => {
      await lapsed(3);
      await used(PLANS.growth.monthlyCampaignMessages - 3);
      const results = await Promise.all([send(), send()]);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      // The loser is told either "busy" (409) or "over the allowance" (402).
      expect(results.filter((r) => r.status === 402 || r.status === 409)).toHaveLength(1);
      expect(await Campaign.countDocuments({ businessId })).toBe(2);
    });

    it('releases the lock after an over-allowance refusal', async () => {
      await lapsed(3);
      await used(PLANS.growth.monthlyCampaignMessages - 2);
      expect((await send()).status).toBe(402);
      expect(await redis.exists(`campaign:create:${businessId}`)).toBe(0);
    });
  });

  /* ── iCal feed, PDF report, boost ── */

  describe('calendar feed', () => {
    it('refuses to create a feed on Growth', async () => {
      expectPlanRequired(await call(`/businesses/${businessId}/calendar-feed`, { method: 'POST' }), 'calendarFeed');
    });

    it('serves a Pro feed, and stops serving it after a downgrade', async () => {
      await setPlan('pro');
      const created = await call(`/businesses/${businessId}/calendar-feed`, { method: 'POST' });
      expect(created.status).toBe(201);
      const file = new URL(String(created.json.url)).pathname.replace('/public', '');

      const served = await call(`/public${file}`, { token: null });
      expect(served.status).toBe(200);
      expect(served.text).toContain('BEGIN:VCALENDAR');

      await setPlan('growth');
      const after = await call(`/public${file}`, { token: null });
      expect(after.status).toBe(404);

      await setPlan('pro'); // the same link works again on upgrade
      expect((await call(`/public${file}`, { token: null })).status).toBe(200);
    });

    it('keeps the CSV export on Growth', async () => {
      expect((await call(`/businesses/${businessId}/export/appointments.csv?from=2026-11-01&to=2026-11-30`)).status).toBe(200);
    });
  });

  describe('PDF activity report', () => {
    it('refuses the PDF on Growth but keeps the on-screen report', async () => {
      expectPlanRequired(await call(`/businesses/${businessId}/audit/report.pdf?from=2026-11-01&to=2026-11-30`), 'auditReport');
      expect((await call(`/businesses/${businessId}/audit?from=2026-11-01&to=2026-11-30`)).status).toBe(200);
    });

    it('renders the PDF on Pro', async () => {
      await setPlan('pro');
      const r = await call(`/businesses/${businessId}/audit/report.pdf?from=2026-11-01&to=2026-11-30`);
      expect(r.status).toBe(200);
      expect(r.text.startsWith('%PDF')).toBe(true);
    });
  });

  describe('marketplace boost', () => {
    it('refuses to start a boost on Growth', async () => {
      expectPlanRequired(await call(`/businesses/${businessId}/grow/boost`, { method: 'POST' }), 'boost');
      expect((await Business.findById(businessId).lean())?.boost?.until ?? null).toBeNull();
    });

    it('starts a boost on Pro', async () => {
      await setPlan('pro');
      expect((await call(`/businesses/${businessId}/grow/boost`, { method: 'POST' })).status).toBe(200);
    });

    it('stops featuring a boosted business that drops to Growth', () => {
      const until = new Date(Date.now() + DAY);
      expect(isBoosted({ boost: { until }, plan: 'pro' })).toBe(true);
      expect(isBoosted({ boost: { until }, plan: null })).toBe(true);
      expect(isBoosted({ boost: { until }, plan: 'growth', trialEndsAt: null })).toBe(false);
      expect(isBoosted({ boost: { until: new Date(Date.now() - 1) }, plan: 'pro' })).toBe(false);
    });
  });

  /* ── registration ── */

  describe('new sign-ups', () => {
    it(`start on Growth with a ${TRIAL_DAYS}-day Pro trial`, async () => {
      const { createAuthRouter } = await import('../src/auth/routes.js');
      const { User } = await import('../src/models/User.js');
      const app = express();
      app.use('/auth', createAuthRouter(redis));
      const s = app.listen(0);
      const email = `plans-${Date.now()}@example.com`;
      try {
        const res = await fetch(`http://127.0.0.1:${(s.address() as AddressInfo).port}/auth/register`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            businessName: `Plans Signup ${Date.now()}`,
            category: 'salon',
            city: 'Multan',
            ownerName: 'Owner',
            email,
            password: 'correct-horse-1',
          }),
        });
        expect(res.status).toBe(201);
        const user = await User.findOne({ email }).lean();
        const created = await Business.findById(user!.businessIds[0]).lean();
        expect(created?.plan).toBe('growth');
        const days = (created!.trialEndsAt!.getTime() - Date.now()) / DAY;
        expect(days).toBeGreaterThan(TRIAL_DAYS - 0.01);
        expect(days).toBeLessThanOrEqual(TRIAL_DAYS);
        expect(effectivePlan({ plan: 'growth', trialEndsAt: created!.trialEndsAt })).toBe('pro');
        await Business.deleteOne({ _id: created!._id });
        await User.deleteOne({ email });
      } finally {
        s.close();
      }
    });
  });
});
