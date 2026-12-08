import type { AddressInfo } from 'node:net';
import express from 'express';
import mongoose from 'mongoose';
import { DateTime } from 'luxon';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALERT_TYPE,
  BOOKING_STATUS,
  BRIEFING_KIND,
  BRIEFING_PREVIEW_CHARS,
  PHRASED_BY,
  type AlertFacts,
  type DailyFacts,
  type WeeklyFacts,
} from '@scalivo/shared';

/**
 * Gemini, replaced: these tests check what the phrasing layer is ASKED for
 * (short or full) and what happens to its answer — never a real network call.
 * Returns null (no key) unless a test says otherwise.
 */
const generate = vi.hoisted(() => vi.fn(async (_request: { instruction: string; input: string }) => null as string | null));
vi.mock('../src/lib/gemini.js', () => ({ generate }));

const { signToken } = await import('../src/auth/jwt.js');
const { createAgentRouter } = await import('../src/agent/routes.js');
const { briefBusiness } = await import('../src/agent/job.js');
const { deliverBriefing } = await import('../src/agent/deliver.js');
const { template } = await import('../src/agent/templates.js');
const learning = await import('../src/agent/learning.js');
const { AgentProfile } = await import('../src/models/AgentProfile.js');
const { Booking } = await import('../src/models/Booking.js');
const { Briefing } = await import('../src/models/Briefing.js');
const { Business } = await import('../src/models/Business.js');
const { Client } = await import('../src/models/Client.js');
const { ClientProfile } = await import('../src/models/ClientProfile.js');
const { Service } = await import('../src/models/Service.js');
const { Staff } = await import('../src/models/Staff.js');
const { infraReady } = await import('./infra.js');

const { LEARNING, nextCadence, nextDetail, engagementStats, isNotableDay, folded, adapt } = learning;
type Signal = import('../src/agent/learning.js').Signal;
type SendDeps = import('../src/notifications/send.js').SendDeps;

/**
 * The Learning Layer — plan 3.4 (backend/src/agent/learning.ts).
 *
 * The pure rules first, because they are the policy and need no database:
 * scoring, both switches in both directions, and the hysteresis that stops a
 * borderline owner flapping between modes every tick. Then the pass itself:
 * what notable mode skips and what it never skips, and the routes the app and
 * dashboard use to feed it.
 */

const NOW = new Date('2026-10-14T03:00:00Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A briefing `daysAgo` old. Newest-first arrays are built by the callers. */
function signal(daysAgo: number, opts: Partial<Signal> & { open?: boolean } = {}): Signal {
  const createdAt = new Date(NOW.getTime() - daysAgo * DAY);
  return {
    kind: opts.kind ?? BRIEFING_KIND.DAILY,
    createdAt,
    readAt: opts.readAt ?? (opts.open ? new Date(createdAt.getTime() + 30 * 60_000) : null),
    readVia: opts.readVia ?? null,
    expandedAt: opts.expandedAt ?? null,
    actedAt: opts.actedAt ?? null,
    body: opts.body ?? 'x'.repeat(BRIEFING_PREVIEW_CHARS + 20),
    fullBody: opts.fullBody ?? null,
  };
}

/** `n` mornings, newest first, the ones whose index is in `opened` opened. */
const mornings = (n: number, opened: number[] = [], start = 1) =>
  Array.from({ length: n }, (_, i) => signal(start + i, { open: opened.includes(i) }));

describe('learning — frequency', () => {
  it('needs a real sample before judging anybody', () => {
    expect(nextCadence('daily', mornings(LEARNING.CADENCE_MIN_SAMPLE - 1), NOW)).toBeNull();
  });

  it('moves to notable-only when most mornings go unopened', () => {
    const next = nextCadence('daily', mornings(14, [6, 11]), NOW);
    expect(next?.to).toBe('notable');
    expect(next?.reason).toContain('12 of your last 14');
  });

  it('stays daily at a 25% open rate or better', () => {
    // 4 of 14 = 28.6%.
    expect(nextCadence('daily', mornings(14, [5, 7, 9, 11]), NOW)).toBeNull();
  });

  it('ignores a briefing that has not had time to be opened', () => {
    // Ten ignored mornings, but the newest only an hour old: nine settled → too few.
    const rows = [
      { ...signal(0), createdAt: new Date(NOW.getTime() - HOUR) },
      ...mornings(9),
    ];
    expect(nextCadence('daily', rows, NOW)).toBeNull();
  });

  it('comes back to daily when 3 of the last 5 are opened, of any kind', () => {
    const rows = [
      signal(1, { open: true, kind: BRIEFING_KIND.WEEKLY }),
      signal(2, { open: true, kind: BRIEFING_KIND.ALERT }),
      signal(3),
      signal(4, { open: true }),
      ...mornings(10, [], 5),
    ];
    const next = nextCadence('notable', rows, NOW);
    expect(next?.to).toBe('daily');
    expect(nextCadence('notable', rows.slice(1), NOW)).toBeNull();
  });

  it('does not flap: a state that satisfies both rules stays where it is', () => {
    // 3 of 14 opened (21% — below the bar), but all three in the last five.
    const rows = mornings(14, [0, 1, 2]);
    expect(nextCadence('daily', rows, NOW)).toBeNull();
    expect(nextCadence('notable', rows, NOW)?.to).toBe('daily');
  });
});

describe('learning — detail', () => {
  const read = (daysAgo: number, extra: Partial<Signal> = {}) => signal(daysAgo, { open: true, ...extra });

  it('shortens when opened briefings are rarely expanded or acted on', () => {
    const rows = [read(1, { expandedAt: NOW }), ...Array.from({ length: 9 }, (_, i) => read(i + 2))];
    const next = nextDetail('full', rows);
    expect(next?.to).toBe('short');
    expect(next?.reason).toContain('9 of your last 10');
  });

  it('only counts briefings that were folded, and never alerts', () => {
    const unfolded = Array.from({ length: 10 }, (_, i) => read(i + 1, { body: 'Short and sweet.' }));
    expect(nextDetail('full', unfolded)).toBeNull();
    const alerts = Array.from({ length: 10 }, (_, i) => read(i + 1, { kind: BRIEFING_KIND.ALERT }));
    expect(nextDetail('full', alerts)).toBeNull();
    expect(folded({ body: 'tiny', fullBody: 'the rest' })).toBe(true);
  });

  it('returns to full when 2 of the last 5 are expanded', () => {
    const rows = [
      read(1, { fullBody: 'all of it', body: 'gist', expandedAt: NOW }),
      read(2, { fullBody: 'all of it', body: 'gist' }),
      read(3, { fullBody: 'all of it', body: 'gist', actedAt: NOW }),
    ];
    expect(nextDetail('short', rows)?.to).toBe('full');
    expect(nextDetail('short', rows.slice(1))).toBeNull();
  });

  it('does not flap back to short straight after recovering', () => {
    const rows = [
      read(1, { expandedAt: NOW }),
      read(2, { expandedAt: NOW }),
      ...Array.from({ length: 10 }, (_, i) => read(i + 3)),
    ];
    // 2 of 10 = 20%, at the bar — and the recovery rule holds anyway.
    expect(nextDetail('full', rows)).toBeNull();
  });
});

describe('learning — scoring', () => {
  it('summarises opens, push opens, time to open, expands and actions', () => {
    const rows = [
      signal(0.1), // not settled, not counted
      signal(1, { readAt: new Date(NOW.getTime() - DAY + 10 * 60_000), readVia: 'push' }),
      signal(2, { readAt: new Date(NOW.getTime() - 2 * DAY + 30 * 60_000), readVia: 'list', expandedAt: NOW }),
      signal(3, { actedAt: NOW }),
      signal(4),
    ];
    const stats = engagementStats(rows, NOW);
    expect(stats).toMatchObject({
      sent: 4,
      opened: 2,
      openRate: 0.5,
      fromPush: 1,
      medianMinutesToOpen: 20,
      expanded: 1,
      acted: 1,
    });
    expect(engagementStats([], NOW).openRate).toBeNull();
  });

  it('calls a morning notable only when there is something to decide', () => {
    const day: DailyFacts = {
      kind: BRIEFING_KIND.DAILY,
      date: '2026-10-14',
      appointments: 4,
      expectedRevenueMinor: 2_000_000,
      firstStartsAt: null,
      lastEndsAt: null,
      unconfirmed: 0,
      firstTimers: 0,
      openHours: 3,
    };
    expect(isNotableDay(day)).toBe(false);
    expect(isNotableDay({ ...day, unconfirmed: 1 })).toBe(true);
    expect(isNotableDay({ ...day, firstTimers: 2 })).toBe(true);
    expect(isNotableDay({ ...day, appointments: 0 })).toBe(false);
  });
});

describe('learning — short templates', () => {
  const day: DailyFacts = {
    kind: BRIEFING_KIND.DAILY,
    date: '2026-10-14',
    appointments: 5,
    expectedRevenueMinor: 2_500_000,
    firstStartsAt: '2026-10-14T05:00:00Z',
    lastEndsAt: '2026-10-14T12:00:00Z',
    unconfirmed: 2,
    firstTimers: 1,
    openHours: 3.5,
  };
  const week: WeeklyFacts = {
    kind: BRIEFING_KIND.WEEKLY,
    from: '2026-10-05',
    to: '2026-10-11',
    bookings: 30,
    completed: 25,
    noShows: 2,
    revenueMinor: 12_500_000,
    previousRevenueMinor: 10_000_000,
    topServiceName: 'Hydrafacial',
    topServiceRevenueMinor: 5_000_000,
    bookedAhead: 12,
    bookedAheadRevenueMinor: 6_000_000,
    dueToReturn: 4,
  };
  const alert: AlertFacts = {
    kind: BRIEFING_KIND.ALERT,
    alertType: ALERT_TYPE.LAPSED_PILEUP,
    value: 9,
    context: 20,
    date: null,
  };

  it('says less, keeps the headline and actions, and still names what needs a decision', () => {
    for (const facts of [day, week]) {
      const full = template(facts, 'Salon', 'Asia/Karachi', 'full');
      const short = template(facts, 'Salon', 'Asia/Karachi', 'short');
      expect(short.body.length).toBeLessThan(full.body.length);
      expect(short.body.length).toBeLessThanOrEqual(BRIEFING_PREVIEW_CHARS);
      expect(short.headline).toBe(full.headline);
      expect(short.actions).toEqual(full.actions);
    }
    expect(template(day, 'Salon', 'Asia/Karachi', 'short').body).toContain('2 not confirmed');
  });

  it('never shortens an alert', () => {
    expect(template(alert, 'Salon', 'Asia/Karachi', 'short')).toEqual(
      template(alert, 'Salon', 'Asia/Karachi', 'full'),
    );
  });
});

/* =========================================================== with a database */

const infraUp = await infraReady({ replicaSet: true });

describe.skipIf(!infraUp)('learning — the pass and the routes', () => {
  const TZ = 'Asia/Karachi';
  const stamp = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
  const deps = {} as SendDeps;
  const WEDNESDAY = DateTime.fromISO('2026-10-14T00:00', { zone: TZ });
  const at = (hour: number) => WEDNESDAY.set({ hour, minute: 5 }).toJSDate();
  const monday = (hour: number) => WEDNESDAY.startOf('week').set({ hour, minute: 5 }).toJSDate();

  let businessId: string;
  let serviceId: string;
  let staffId: string;
  const clients: string[] = [];
  let base: string;
  let token: string;
  let server: ReturnType<express.Express['listen']>;

  const fresh = async () => (await Business.findById(businessId))!;

  /** A regular by default — a first-timer would make any morning notable. */
  async function booking(hour: number, status: string = BOOKING_STATUS.CONFIRMED) {
    const client = await Client.create({
      phone: `9231${String(Date.now()).slice(-6)}${String(clients.length).padStart(2, '0')}`,
      displayName: 'Learner',
    });
    clients.push(String(client._id));
    await ClientProfile.create({ businessId, clientId: String(client._id), totalVisits: 3 });
    return Booking.create({
      businessId,
      clientId: String(client._id),
      serviceId,
      staffId,
      startsAt: WEDNESDAY.set({ hour }).toJSDate(),
      durationMinutes: 45,
      status,
      priceMinor: 500_000,
      source: 'whatsapp',
    });
  }

  /** History straight into the collection, so createdAt can be in the past. */
  async function history(rows: Signal[]) {
    await Briefing.collection.insertMany(
      rows.map((row, i) => ({
        businessId,
        kind: row.kind,
        alertType: null,
        dedupeKey: `history-${i}-${row.createdAt.toISOString()}`,
        scheduledFor: row.createdAt,
        headline: 'Earlier',
        body: row.body,
        facts: { kind: row.kind },
        phrasedBy: 'template',
        actions: [],
        pushedTo: 0,
        readAt: row.readAt,
        readVia: row.readVia ?? null,
        expandedAt: row.expandedAt ?? null,
        actedAt: row.actedAt ?? null,
        detail: 'full',
        fullBody: row.fullBody ?? null,
        createdAt: row.createdAt,
        updatedAt: row.createdAt,
      })),
    );
  }

  /** Fourteen ignored mornings before `from`: enough to move to notable-only. */
  const ignored = (from: Date) =>
    Array.from({ length: 14 }, (_, i) => ({
      ...signal(0),
      createdAt: new Date(from.getTime() - (i + 1) * DAY),
    }));

  const request = (path: string, method = 'GET', body?: object) =>
    fetch(`${base}/businesses/${businessId}/agent${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(5000),
    });

  beforeAll(async () => {
    await Promise.all([Briefing.syncIndexes(), AgentProfile.syncIndexes()]);
    const business = await Business.create({
      name: 'Learning Test Salon',
      slug: `agent-learning-${stamp}`,
      category: 'salon',
      timezone: TZ,
      agent: { briefings: true, hour: 7, whatsappTo: null },
    });
    businessId = String(business._id);
    const service = await Service.create({
      businessId,
      name: 'Hydrafacial',
      durationMinutes: 45,
      priceMinor: 500_000,
    });
    serviceId = String(service._id);
    const staff = await Staff.create({
      businessId,
      name: 'Ayesha',
      serviceIds: [serviceId],
      workingHours: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        dayOfWeek,
        opensAt: '09:00',
        closesAt: '18:00',
      })),
    });
    staffId = String(staff._id);

    token = signToken({ userId: `learning-owner-${stamp}`, role: 'owner', businessIds: [businessId] });
    const app = express();
    app.use('/businesses', createAgentRouter(deps));
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    generate.mockReset();
    generate.mockResolvedValue(null);
    await Promise.all([
      Briefing.deleteMany({ businessId }),
      Booking.deleteMany({ businessId }),
      ClientProfile.deleteMany({ businessId }),
      AgentProfile.deleteMany({ businessId }),
      Business.updateOne({ _id: businessId }, { $set: { 'agent.briefings': true, plan: null } }),
    ]);
  });

  afterAll(async () => {
    await Promise.all([
      Briefing.deleteMany({ businessId }),
      Booking.deleteMany({ businessId }),
      AgentProfile.deleteMany({ businessId }),
      ClientProfile.deleteMany({ businessId }),
      Service.deleteMany({ businessId }),
      Staff.deleteMany({ businessId }),
      Client.deleteMany({ _id: { $in: clients } }),
      Business.deleteOne({ _id: businessId }),
    ]);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await mongoose.disconnect();
  });

  it('learns notable-only from ignored mornings, records why, and skips a quiet day', async () => {
    await history(ignored(at(7)));
    await booking(11);

    const results = await briefBusiness(deps, await fresh(), at(7));

    expect(results).toContainEqual({ sent: false, reason: 'quiet_day' });
    expect(await Briefing.countDocuments({ businessId, dedupeKey: /^daily:/ })).toBe(0);

    const profile = await AgentProfile.findOne({ businessId }).lean();
    expect(profile?.learnedCadence).toBe('notable');
    expect(profile?.changes).toHaveLength(1);
    expect(profile?.changes[0]).toMatchObject({ field: 'frequency', from: 'daily', to: 'notable', by: 'learning' });

    // Re-running the same morning changes nothing and records nothing new.
    await briefBusiness(deps, await fresh(), at(7));
    expect((await AgentProfile.findOne({ businessId }).lean())?.changes).toHaveLength(1);
  });

  it('in notable mode still sends a morning with something to decide', async () => {
    await history(ignored(at(7)));
    await booking(11, BOOKING_STATUS.PENDING);

    const results = await briefBusiness(deps, await fresh(), at(7));

    expect(results.filter((r) => r.sent)).toHaveLength(1);
    expect(await Briefing.countDocuments({ businessId, dedupeKey: /^daily:/ })).toBe(1);
  });

  it('always sends the Monday summary, whatever the frequency', async () => {
    await history(ignored(monday(7)));
    await AgentProfile.create({ businessId, learnedCadence: 'notable' });

    await briefBusiness(deps, await fresh(), monday(7));

    expect(await Briefing.countDocuments({ businessId, kind: BRIEFING_KIND.WEEKLY })).toBe(1);
  });

  it('never suppresses an alert', async () => {
    await AgentProfile.create({ businessId, learnedCadence: 'notable', learnedDetail: 'short', frequency: 'notable', detail: 'short' });

    const result = await deliverBriefing(deps, {
      businessId,
      businessName: 'Learning Test Salon',
      timezone: TZ,
      kind: BRIEFING_KIND.ALERT,
      alertType: ALERT_TYPE.LAPSED_PILEUP,
      dedupeKey: `alert:lapsed_pileup:${stamp}`,
      scheduledFor: at(14),
      facts: { kind: BRIEFING_KIND.ALERT, alertType: ALERT_TYPE.LAPSED_PILEUP, value: 9, context: 20, date: null },
      // Even asked for short, an alert stays whole.
      detail: 'short',
    });

    expect(result.sent).toBe(true);
    const row = await Briefing.findOne({ businessId, kind: BRIEFING_KIND.ALERT });
    expect(row?.detail).toBe('full');
    expect(row?.fullBody).toBeNull();
  });

  it("follows the owner's override over what it learned, and freezes learning", async () => {
    await history(ignored(at(7)));
    await AgentProfile.create({ businessId, frequency: 'daily' });
    await booking(11);

    const results = await briefBusiness(deps, await fresh(), at(7));

    expect(results.filter((r) => r.sent)).toHaveLength(1);
    const profile = await AgentProfile.findOne({ businessId }).lean();
    expect(profile?.learnedCadence).toBe('daily');
    expect(profile?.changes).toHaveLength(0);
  });

  it('returns to daily once the owner starts opening again', async () => {
    await history([
      ...[1, 2, 3].map((d) => ({ ...signal(0), createdAt: new Date(at(7).getTime() - d * DAY), readAt: new Date(at(7).getTime() - d * DAY + HOUR) })),
      ...ignored(new Date(at(7).getTime() - 3 * DAY)),
    ]);
    await AgentProfile.create({ businessId, learnedCadence: 'notable' });
    await booking(11);

    expect((await adapt(businessId, at(7))).cadence).toBe('daily');
    const results = await briefBusiness(deps, await fresh(), at(7));
    expect(results.filter((r) => r.sent)).toHaveLength(1);
  });

  it('a short briefing keeps the full text, and asks the phrasing layer for short', async () => {
    await AgentProfile.create({ businessId, detail: 'short' });
    await booking(10, BOOKING_STATUS.PENDING);
    await booking(12);
    // Rewords without touching a figure, so the figure check accepts it.
    generate.mockImplementation(async ({ input }) => `This morning: ${input}`);

    await briefBusiness(deps, await fresh(), at(7));

    const row = (await Briefing.findOne({ businessId, kind: BRIEFING_KIND.DAILY }))!;
    expect(row.detail).toBe('short');
    expect(row.fullBody).toContain('First at');
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0]![0].instruction).toContain('under 25 words');
    expect(row.phrasedBy).toBe(PHRASED_BY.GEMINI);
    expect(row.body).toBe(`This morning: ${template(row.facts as DailyFacts, 'x', TZ, 'short').body}`);
  });

  it('falls back to the short template when the rewrite changes a figure', async () => {
    await AgentProfile.create({ businessId, detail: 'short' });
    await booking(10);
    generate.mockResolvedValue('Three appointments today worth Rs 99,000 in total, a good day.');

    await briefBusiness(deps, await fresh(), at(7));

    const row = (await Briefing.findOne({ businessId, kind: BRIEFING_KIND.DAILY }))!;
    expect(row.phrasedBy).toBe(PHRASED_BY.TEMPLATE);
    expect(row.body).toBe(template(row.facts as DailyFacts, 'x', TZ, 'short').body);
  });

  it('asks for the full phrasing by default', async () => {
    await booking(10);
    await briefBusiness(deps, await fresh(), at(7));
    expect(generate.mock.calls[0]![0].instruction).toContain('under 60 words');
    expect((await Briefing.findOne({ businessId }))?.fullBody).toBeNull();
  });

  it('records where a briefing was opened, first open wins', async () => {
    await history([signal(1)]);
    const row = (await Briefing.findOne({ businessId }))!;

    expect((await request(`/briefings/${row._id}/read`, 'POST', { via: 'push' })).status).toBe(200);
    expect((await request(`/briefings/${row._id}/read`, 'POST', { via: 'list' })).status).toBe(200);
    expect((await Briefing.findById(row._id))?.readVia).toBe('push');
    expect((await request(`/briefings/${row._id}/read`, 'POST', { via: 'fax' })).status).toBe(400);
  });

  it('records expanding and acting once, and treats either as a read', async () => {
    await history([signal(1)]);
    const row = (await Briefing.findOne({ businessId }))!;

    const first = (await (await request(`/briefings/${row._id}/engagement`, 'POST', { event: 'expanded' })).json()) as {
      readAt: string;
      expandedAt: string;
      actedAt: string | null;
    };
    expect(first.readAt).toBeTruthy();
    expect(first.expandedAt).toBeTruthy();
    expect(first.actedAt).toBeNull();

    const second = (await (await request(`/briefings/${row._id}/engagement`, 'POST', { event: 'expanded' })).json()) as {
      expandedAt: string;
    };
    expect(second.expandedAt).toBe(first.expandedAt);
    expect((await Briefing.findById(row._id))?.readVia).toBe('list');

    expect((await request(`/briefings/${row._id}/engagement`, 'POST', { event: 'liked' })).status).toBe(400);
    expect((await request(`/briefings/65a000000000000000000001/engagement`, 'POST', { event: 'acted' })).status).toBe(404);
  });

  it('exposes the settings, stats and notice, and lets the owner pin both settings', async () => {
    await history(ignored(new Date()));
    await adapt(businessId);

    const before = (await (await request('/settings')).json()) as {
      frequency: string;
      detail: string;
      learning: { cadence: string; notice: string | null; engagement: { sent: number; openRate: number }; lastChange: { by: string } };
    };
    expect(before.frequency).toBe('auto');
    expect(before.learning.cadence).toBe('notable');
    expect(before.learning.notice).toContain('14 of your last 14');
    expect(before.learning.engagement).toMatchObject({ sent: 14, openRate: 0 });
    expect(before.learning.lastChange.by).toBe('learning');

    for (const body of [{ frequency: 'hourly' }, { detail: 'medium' }]) {
      expect((await request('/settings', 'PATCH', body)).status).toBe(400);
    }

    const pinned = (await (await request('/settings', 'PATCH', { frequency: 'daily', detail: 'short' })).json()) as typeof before;
    expect(pinned.frequency).toBe('daily');
    expect(pinned.detail).toBe('short');
    expect(pinned.learning.cadence).toBe('daily');
    expect(pinned.learning.notice).toBeNull();
    expect(pinned.learning.lastChange.by).toBe('owner');

    const feed = (await (await request('/briefings')).json()) as { settings: typeof before };
    expect(feed.settings.frequency).toBe('daily');
  });
});
