import type { AddressInfo } from 'node:net';
import express from 'express';
import mongoose from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BOOKING_STATUS, DELIVERY_STATUS, PLANS } from '@scalivo/shared';
import { createAdminRouter } from '../src/admin/routes.js';
import { signToken } from '../src/auth/jwt.js';
import { Booking } from '../src/models/Booking.js';
import { Business } from '../src/models/Business.js';
import { Notification } from '../src/models/Notification.js';
import { infraReady } from './infra.js';

const ready = await infraReady();
const DAY = 24 * 60 * 60 * 1000;
const ALLOWANCE = PLANS.growth.monthlyBookings!;

type Row = Record<string, unknown> & { businessId: string };

/** The weekly review: failed messages, unconfirmed bookings, over allowance, grace ended. */
describe.skipIf(!ready)('admin: weekly review', () => {
  const stamp = Date.now();
  const ids: Record<string, string> = {};
  let server: ReturnType<express.Express['listen']>;
  let base: string;
  const admin = signToken({ userId: 'admin-review-test', role: 'admin', businessIds: [] });

  const review = async (query = '', token = admin) => {
    const res = await fetch(`${base}/admin/review${query}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000),
    });
    return { status: res.status, json: (await res.json()) as Record<string, Row[]> };
  };
  const entry = (list: Row[], key: string) => list.find((r) => r.businessId === ids[key]);

  const booking = (businessId: string, over: Record<string, unknown> = {}) => ({
    businessId,
    clientId: 'client-1',
    staffId: 'staff-1',
    serviceId: 'service-1',
    startsAt: new Date(Date.now() + DAY),
    durationMinutes: 30,
    status: BOOKING_STATUS.CONFIRMED,
    priceMinor: 1000,
    source: 'whatsapp',
    ...over,
  });

  const notification = (businessId: string, status: string, ago: number, lastError: string | null = null) => ({
    businessId,
    clientId: 'client-1',
    kind: 'reminder',
    dedupeKey: `review-test-${stamp}-${Math.random()}`,
    scheduledFor: new Date(Date.now() - ago),
    status,
    lastError,
  });

  beforeAll(async () => {
    const now = Date.now();
    const specs: Record<string, Record<string, unknown>> = {
      messages: { plan: 'growth' },
      unconfirmed: { plan: 'growth' },
      growthOver: { plan: 'growth' },
      growthUnder: { plan: 'growth' },
      proOver: { plan: 'pro' },
      trialOver: { plan: 'growth', trialEndsAt: new Date(now + 3 * DAY) },
      graceOver: { plan: 'pro', paidUntil: new Date(now - 8 * DAY) },
      inGrace: { plan: 'pro', paidUntil: new Date(now - 3 * DAY) },
      growthLapsed: { plan: 'growth', paidUntil: new Date(now - 30 * DAY) },
    };
    const created = await Business.create(
      Object.entries(specs).map(([key, spec]) => ({
        slug: `review-${key.toLowerCase()}-${stamp}`,
        name: `Review ${key} ${stamp}`,
        category: 'salon',
        ...spec,
      })),
    );
    Object.keys(specs).forEach((key, i) => (ids[key] = String(created[i]!._id)));

    await Notification.create([
      notification(ids.messages!, DELIVERY_STATUS.FAILED, DAY, 'session closed'),
      notification(ids.messages!, DELIVERY_STATUS.FAILED, 2 * 60 * 60 * 1000, 'number not on WhatsApp'),
      notification(ids.messages!, DELIVERY_STATUS.FAILED, 10 * DAY, 'too old'),
      notification(ids.messages!, DELIVERY_STATUS.DELIVERED, 60 * 60 * 1000),
    ]);

    await Booking.create([
      booking(ids.unconfirmed!, { unconfirmedAlertAt: new Date(now - DAY), status: BOOKING_STATUS.NO_SHOW }),
      booking(ids.unconfirmed!, { undeliveredAlertAt: new Date(now - 2 * DAY) }),
      booking(ids.unconfirmed!, { unconfirmedAlertAt: new Date(now - 10 * DAY) }),
      booking(ids.unconfirmed!),
    ]);

    const many = (businessId: string, n: number) => Array.from({ length: n }, () => booking(businessId));
    await Booking.insertMany([
      ...many(ids.growthOver!, ALLOWANCE + 3),
      ...many(ids.proOver!, ALLOWANCE + 3),
      ...many(ids.trialOver!, ALLOWANCE + 3),
      ...many(ids.growthUnder!, 5),
    ]);

    const app = express();
    app.use('/admin', createAdminRouter());
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.close();
    const all = Object.values(ids);
    await Promise.all([
      Booking.deleteMany({ businessId: { $in: all } }),
      Notification.deleteMany({ businessId: { $in: all } }),
      Business.deleteMany({ _id: { $in: all } }),
    ]);
    await mongoose.disconnect();
  });

  it('counts failed messages in the window, with the latest error', async () => {
    const { status, json } = await review();
    expect(status).toBe(200);
    expect(json.days).toBe(7);
    expect(entry(json.failedMessages!, 'messages')).toMatchObject({
      businessName: `Review messages ${stamp}`,
      count: 2,
      lastError: 'number not on WhatsApp',
    });
    expect(entry(json.failedMessages!, 'unconfirmed')).toBeUndefined();
  });

  it('counts unconfirmed and undelivered alerts in the window, and how many became no-shows', async () => {
    const week = await review();
    expect(entry(week.json.unconfirmedBookings!, 'unconfirmed')).toMatchObject({ unconfirmed: 1, undelivered: 1, noShows: 1 });
    const fortnight = await review('?days=14');
    expect(entry(fortnight.json.unconfirmedBookings!, 'unconfirmed')).toMatchObject({ unconfirmed: 2, undelivered: 1 });
    expect(entry(fortnight.json.failedMessages!, 'messages')?.count).toBe(3);
  });

  it('lists businesses over their effective plan’s booking allowance this month', async () => {
    const { json } = await review();
    expect(entry(json.overAllowance!, 'growthOver')).toMatchObject({
      plan: 'growth',
      bookings: ALLOWANCE + 3,
      allowance: ALLOWANCE,
      month: expect.stringMatching(/^\d{4}-\d{2}$/),
    });
    // Pro has no allowance, and a trial is Pro until it ends.
    for (const key of ['proOver', 'trialOver', 'growthUnder']) expect(entry(json.overAllowance!, key), key).toBeUndefined();
  });

  it('lists Pro businesses whose grace period is over', async () => {
    const { json } = await review();
    expect(entry(json.graceEnded!, 'graceOver')).toMatchObject({ plan: 'pro', businessName: `Review graceOver ${stamp}` });
    expect(new Date(entry(json.graceEnded!, 'graceOver')!.paidUntil as string).getTime()).toBeLessThan(Date.now() - 7 * DAY);
    expect(entry(json.graceEnded!, 'inGrace')).toBeUndefined();
    expect(entry(json.graceEnded!, 'growthLapsed')).toBeUndefined();
  });

  it.each(['?days=0', '?days=32', '?days=x'])('refuses %s', async (query) => {
    expect((await review(query)).status).toBe(400);
  });

  it('is hidden from owners', async () => {
    const owner = signToken({ userId: 'review-owner', role: 'owner', businessIds: [ids.messages!] });
    expect((await review('', owner)).status).toBe(404);
  });
});
