import type { AddressInfo } from 'node:net';
import express from 'express';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BOOKING_STATUS } from '@scalivo/shared';
import { createExpenseRouter } from '../src/expenses/routes.js';
import { appliesIn, monthsEnding, occursOn } from '../src/expenses/service.js';
import { buildReport } from '../src/analytics/report.js';
import { signToken } from '../src/auth/jwt.js';
import { wallClockToUtc } from '../src/lib/time.js';
import { Booking } from '../src/models/Booking.js';
import { Business } from '../src/models/Business.js';
import { Expense } from '../src/models/Expense.js';
import { infraReady } from './infra.js';

/**
 * Expenses and profit.
 *
 * What would go wrong quietly: a recurring expense counted in the wrong months
 * (or copied, and then counted twice), staff seeing what the business spends,
 * and profit's revenue drifting away from the analytics page's revenue.
 */

const TZ = 'Asia/Karachi';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = (res: Response): Promise<any> => res.json();

describe('expense months (pure)', () => {
  const rent = { month: '2026-01', date: '2026-01-31', recurring: true, endMonth: '2026-03' };

  it('counts a recurring expense from its month to its end month, inclusive', () => {
    expect(['2025-12', '2026-01', '2026-02', '2026-03', '2026-04'].map((m) => appliesIn(rent, m))).toEqual([
      false,
      true,
      true,
      true,
      false,
    ]);
    expect(appliesIn({ ...rent, endMonth: null }, '2030-07')).toBe(true);
  });

  it('counts a one-off only in its own month', () => {
    const once = { month: '2026-02', date: '2026-02-10', recurring: false, endMonth: null };
    expect(appliesIn(once, '2026-02')).toBe(true);
    expect(appliesIn(once, '2026-03')).toBe(false);
  });

  it('clamps the day to the end of shorter months', () => {
    expect(occursOn(rent, '2026-02')).toBe('2026-02-28');
    expect(occursOn(rent, '2028-02')).toBe('2028-02-29');
    expect(occursOn(rent, '2026-04')).toBe('2026-04-30');
    expect(occursOn({ date: '2026-02-10', recurring: false }, '2026-05')).toBe('2026-02-10');
  });

  it('builds month windows across a year boundary', () => {
    expect(monthsEnding('2026-02', 4)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });
});

const infraUp = await infraReady();

describe.skipIf(!infraUp)('expenses API', () => {
  const stamp = `exp-${process.pid}-${Date.now().toString(36)}`;
  let businessId: string;
  let otherBusinessId: string;
  let owner: string;
  let otherOwner: string;
  let staff: string;
  let admin: string;
  let serverUrl: string;
  let server: ReturnType<express.Express['listen']>;

  const call = (method: string, path: string, token: string, body?: unknown) =>
    fetch(`${serverUrl}/businesses/${businessId}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });

  const create = async (body: object) => {
    const res = await call('POST', '/expenses', owner, body);
    expect(res.status).toBe(201);
    return (await json(res)).expense as { id: string };
  };

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use('/businesses', createExpenseRouter());
    server = app.listen(0);
    serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const base = { category: 'salon', timezone: TZ, slotIncrementMinutes: 15, minNoticeMinutes: 60, bookingHorizonDays: 30 };
    const [a, b] = await Business.create([
      { ...base, slug: `${stamp}-a`, name: 'Expense Salon' },
      { ...base, slug: `${stamp}-b`, name: 'Other Salon' },
    ]);
    businessId = String(a!._id);
    otherBusinessId = String(b!._id);
    owner = signToken({ userId: 'owner-expenses', role: 'owner', businessIds: [businessId] });
    otherOwner = signToken({ userId: 'owner-other', role: 'owner', businessIds: [otherBusinessId] });
    staff = signToken({ userId: 'staff-expenses', role: 'staff', businessIds: [businessId] });
    admin = signToken({ userId: 'admin-expenses', role: 'admin', businessIds: [] });
  });

  beforeEach(async () => {
    await Promise.all([
      Expense.deleteMany({ businessId: { $in: [businessId, otherBusinessId] } }),
      Booking.deleteMany({ businessId: { $in: [businessId, otherBusinessId] } }),
    ]);
  });

  afterAll(async () => {
    if (server) server.close();
    await Promise.all([
      Expense.deleteMany({ businessId: { $in: [businessId, otherBusinessId] } }),
      Booking.deleteMany({ businessId: { $in: [businessId, otherBusinessId] } }),
      Business.deleteMany({ slug: { $in: [`${stamp}-a`, `${stamp}-b`] } }),
    ]);
    await mongoose.disconnect();
  });

  it('lets the owner add, list, edit and delete', async () => {
    const one = await create({ category: 'supplies', amountMinor: 250_000, date: '2026-03-05', note: 'Wax' });
    await create({ category: 'rent', amountMinor: 8_000_000, date: '2026-01-01', recurring: true });

    let list = await json(await call('GET', '/expenses?month=2026-03', owner));
    expect(list.total).toBe(2);
    expect(list.totalMinor).toBe(8_250_000);
    // Standing costs first.
    expect(list.expenses.map((e: { category: string }) => e.category)).toEqual(['rent', 'supplies']);
    expect(list.expenses[0].occursOn).toBe('2026-03-01');

    const put = await call('PUT', `/expenses/${one.id}`, owner, {
      category: 'supplies',
      amountMinor: 300_000,
      date: '2026-04-02',
      note: 'Wax, moved',
    });
    expect(put.status).toBe(200);
    expect((await json(put)).expense.amountMinor).toBe(300_000);
    list = await json(await call('GET', '/expenses?month=2026-03', owner));
    expect(list.total).toBe(1);
    list = await json(await call('GET', '/expenses?month=2026-04', owner));
    expect(list.totalMinor).toBe(8_300_000);

    expect((await call('DELETE', `/expenses/${one.id}`, owner)).status).toBe(204);
    expect((await call('DELETE', `/expenses/${one.id}`, owner)).status).toBe(404);

    const all = await json(await call('GET', '/expenses', owner));
    expect(all.month).toBeNull();
    expect(all.totalMinor).toBeNull();
    expect(all.total).toBe(1);
  });

  it('keeps staff out entirely and admins read-only', async () => {
    await create({ category: 'rent', amountMinor: 100, date: '2026-03-01' });
    expect((await call('GET', '/expenses?month=2026-03', staff)).status).toBe(404);
    expect((await call('GET', '/analytics/profit?month=2026-03', staff)).status).toBe(404);
    expect((await call('GET', '/expenses/export.csv?month=2026-03', staff)).status).toBe(404);
    expect((await call('POST', '/expenses', staff, { category: 'rent', amountMinor: 1, date: '2026-03-01' })).status).toBe(404);

    expect((await call('GET', '/expenses?month=2026-03', admin)).status).toBe(200);
    expect((await call('POST', '/expenses', admin, { category: 'rent', amountMinor: 1, date: '2026-03-01' })).status).toBe(403);
  });

  it('never crosses businesses', async () => {
    const mine = await create({ category: 'rent', amountMinor: 100, date: '2026-03-01' });
    expect((await call('GET', '/expenses?month=2026-03', otherOwner)).status).toBe(404);

    // The other owner, on their own business, cannot reach this expense by id.
    const res = await fetch(`${serverUrl}/businesses/${otherBusinessId}/expenses/${mine.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${otherOwner}` },
    });
    expect(res.status).toBe(404);
    expect(await Expense.countDocuments({ _id: mine.id })).toBe(1);
  });

  it('validates input', async () => {
    const bad = async (body: object) => {
      const res = await call('POST', '/expenses', owner, body);
      expect(res.status).toBe(400);
      return (await json(res)).fields as Record<string, string>;
    };
    const ok = { category: 'rent', amountMinor: 100, date: '2026-03-01' };
    expect(await bad({ ...ok, amountMinor: 0 })).toHaveProperty('amountMinor');
    expect(await bad({ ...ok, amountMinor: 10.5 })).toHaveProperty('amountMinor');
    expect(await bad({ ...ok, amountMinor: '100' })).toHaveProperty('amountMinor');
    expect(await bad({ ...ok, category: 'yacht' })).toHaveProperty('category');
    expect(await bad({ ...ok, date: '2026-02-30' })).toHaveProperty('date');
    expect(await bad({ ...ok, endMonth: '2026-05' })).toHaveProperty('endMonth');
    expect(await bad({ ...ok, recurring: true, endMonth: '2026-02' })).toHaveProperty('endMonth');
    expect(await bad({ ...ok, recurring: true, endMonth: '2026-13' })).toHaveProperty('endMonth');
    expect(await bad({ ...ok, note: 'x'.repeat(281) })).toHaveProperty('note');
    await bad({ ...ok, businessId: otherBusinessId });

    expect((await call('GET', '/expenses?month=March', owner)).status).toBe(400);
    expect((await call('PUT', '/expenses/not-an-id', owner, ok)).status).toBe(404);
  });

  it('materialises a recurring expense in every covered month without copying it', async () => {
    await create({ category: 'rent', amountMinor: 5_000_000, date: '2026-01-31', recurring: true, endMonth: '2026-03' });

    const totals: Record<string, number> = {};
    for (const m of ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04']) {
      const list = await json(await call('GET', `/expenses?month=${m}`, owner));
      totals[m] = list.totalMinor;
      if (m === '2026-02') expect(list.expenses[0].occursOn).toBe('2026-02-28');
    }
    expect(totals).toEqual({ '2025-12': 0, '2026-01': 5_000_000, '2026-02': 5_000_000, '2026-03': 5_000_000, '2026-04': 0 });
    expect(await Expense.countDocuments({ businessId })).toBe(1);
  });

  it('pages a long month', async () => {
    await Expense.insertMany(
      Array.from({ length: 51 }, (_, i) => ({
        businessId,
        category: 'other',
        amountMinor: 100,
        date: `2026-05-${String((i % 28) + 1).padStart(2, '0')}`,
        month: '2026-05',
        createdBy: 'seed',
      })),
    );
    const first = await json(await call('GET', '/expenses?month=2026-05', owner));
    expect(first.expenses).toHaveLength(50);
    expect(first.total).toBe(51);
    expect(first.totalMinor).toBe(5_100);
    const second = await json(await call('GET', '/expenses?month=2026-05&page=2', owner));
    expect(second.expenses).toHaveLength(1);
  });

  it('computes profit on the same revenue the analytics report shows', async () => {
    const booking = (date: string, time: string, status: string, priceMinor: number) =>
      Booking.create({
        businessId,
        staffId: 'staff-1',
        clientId: 'client-1',
        serviceId: new mongoose.Types.ObjectId().toString(),
        startsAt: wallClockToUtc(`${date}T${time}`, TZ),
        durationMinutes: 30,
        status,
        priceMinor,
        source: 'whatsapp',
      });
    await Promise.all([
      // 01:00 Karachi on 1 March is still 28 February in UTC: must count in March.
      booking('2026-03-01', '01:00', BOOKING_STATUS.COMPLETED, 400_000),
      booking('2026-03-15', '14:00', BOOKING_STATUS.COMPLETED, 600_000),
      booking('2026-03-16', '14:00', BOOKING_STATUS.CANCELLED, 900_000),
      booking('2026-03-17', '14:00', BOOKING_STATUS.NO_SHOW, 900_000),
      booking('2026-02-10', '14:00', BOOKING_STATUS.COMPLETED, 200_000),
    ]);
    await create({ category: 'rent', amountMinor: 300_000, date: '2026-02-01', recurring: true });
    await create({ category: 'supplies', amountMinor: 50_000, date: '2026-03-20' });
    await create({ category: 'marketing', amountMinor: 450_000, date: '2026-03-21' });
    // Someone else's money must not leak in.
    await Expense.create({ businessId: otherBusinessId, category: 'rent', amountMinor: 1, date: '2026-03-01', createdBy: 'x' });

    const res = await call('GET', '/analytics/profit?month=2026-03&months=3', owner);
    expect(res.status).toBe(200);
    const profit = await json(res);

    const analytics = await buildReport({ businessId, timezone: TZ, from: '2026-03-01', to: '2026-03-31', granularity: 'month' });
    expect(profit.revenueMinor).toBe(analytics.revenueMinor);
    expect(profit.revenueMinor).toBe(1_000_000);
    expect(profit.expensesMinor).toBe(800_000);
    expect(profit.profitMinor).toBe(200_000);
    expect(profit.marginRate).toBeCloseTo(0.2);
    expect(profit.byCategory).toEqual([
      { category: 'marketing', amountMinor: 450_000 },
      { category: 'rent', amountMinor: 300_000 },
      { category: 'supplies', amountMinor: 50_000 },
    ]);
    expect(profit.trend).toEqual([
      { month: '2026-01', revenueMinor: 0, expensesMinor: 0, profitMinor: 0 },
      { month: '2026-02', revenueMinor: 200_000, expensesMinor: 300_000, profitMinor: -100_000 },
      { month: '2026-03', revenueMinor: 1_000_000, expensesMinor: 800_000, profitMinor: 200_000 },
    ]);

    const empty = await json(await call('GET', '/analytics/profit?month=2026-01&months=1', owner));
    expect(empty.marginRate).toBeNull();
    expect((await call('GET', '/analytics/profit?months=13', owner)).status).toBe(400);
  });

  it('exports a month as CSV, recurring rows included and formulas defused', async () => {
    await create({ category: 'rent', amountMinor: 5_000_000, date: '2026-01-31', recurring: true });
    await create({ category: 'other', amountMinor: 12_345, date: '2026-02-03', note: '=SUM(A1:A9)' });
    await create({ category: 'other', amountMinor: 1, date: '2026-03-03' });

    const res = await call('GET', '/expenses/export.csv?month=2026-02', owner);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toContain(`${stamp}-a-expenses-2026-02.csv`);
    const lines = (await res.text()).replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('"Date","Category","Amount (PKR)","Monthly","Ends","Note","Expense ID"');
    expect(lines[1]).toMatch(/^"2026-02-03","Other","123.45","","","'=SUM\(A1:A9\)"/);
    expect(lines[2]).toMatch(/^"2026-02-28","Rent","50000.00","yes",""/);

    expect((await call('GET', '/expenses/export.csv', owner)).status).toBe(400);
  });
});
