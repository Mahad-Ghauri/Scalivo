import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { infraReady } from './infra.js';

const push = vi.hoisted(() => ({ pushToOwners: vi.fn(async () => 1) }));
vi.mock('../src/push/fcm.js', async (original) => ({ ...(await original<typeof import('../src/push/fcm.js')>()), ...push }));

const { renewalAmountMinor, sendRenewalReminders } = await import('../src/billing/renewals.js');
const { Business } = await import('../src/models/Business.js');
const { SubscriptionPayment } = await import('../src/models/SubscriptionPayment.js');

const ready = await infraReady();
const DAY = 24 * 60 * 60 * 1000;

/** Renewal reminders (billing/renewals.ts): once per stage per paid period. */
describe.skipIf(!ready)('renewal reminders', () => {
  const stamp = Date.now();
  /** Noon in Karachi (07:00 UTC) today: reminders only go out in waking hours. */
  const now = new Date(new Date().setUTCHours(7, 0, 0, 0));
  let id: string;

  /** Pushes this suite's business received, ignoring any other data in the DB. */
  const pushes = () =>
    (push.pushToOwners.mock.calls as unknown as [string, { title: string; body: string; channel: string; route: string }][])
      .filter(([businessId]) => businessId === id)
      .map(([, message]) => message);

  const setPaidUntil = (paidUntil: Date | null, plan = 'pro') =>
    Business.updateOne({ _id: id }, { $set: { paidUntil, plan, renewalReminders: { due: null, grace: null } } });

  beforeAll(async () => {
    id = String((await Business.create({ slug: `renewals-${stamp}`, name: 'Renewals', category: 'salon' }))._id);
  });

  beforeEach(async () => {
    push.pushToOwners.mockClear();
    await SubscriptionPayment.deleteMany({ businessId: id });
  });

  afterAll(async () => {
    await Promise.all([Business.deleteOne({ _id: id }), SubscriptionPayment.deleteMany({ businessId: id })]);
    await mongoose.disconnect();
  });

  it('reminds once in the 5 days before the period ends, and again for the next period', async () => {
    const paidUntil = new Date(now.getTime() + 4 * DAY);
    await setPaidUntil(paidUntil);

    await sendRenewalReminders(now);
    expect(pushes()).toEqual([
      expect.objectContaining({
        title: expect.stringMatching(/^Scalivo payment due \d{1,2} \w{3}$/),
        body: expect.stringContaining('Rs 6,999 for your Pro plan'),
        channel: 'scalivo.account',
        route: '/plan',
        kind: 'billing.due',
        collapseKey: `renewal:${id}`,
      }),
    ]);
    expect((await Business.findById(id).lean())?.renewalReminders?.due).toEqual(paidUntil);

    await sendRenewalReminders(new Date(now.getTime() + DAY));
    expect(pushes()).toHaveLength(1);

    // Paid again: a new period gets its own reminder.
    await Business.updateOne({ _id: id }, { $set: { paidUntil: new Date(now.getTime() + 2 * DAY) } });
    await sendRenewalReminders(now);
    expect(pushes()).toHaveLength(2);
  });

  it('reminds once during the 7-day grace period', async () => {
    const paidUntil = new Date(now.getTime() - 2 * DAY);
    await setPaidUntil(paidUntil, 'growth');

    expect(await sendRenewalReminders(now)).toMatchObject({ grace: expect.any(Number) });
    const [message] = pushes();
    expect(message?.title).toBe('Scalivo payment overdue');
    expect(message?.body).toMatch(/Rs 3,999 for your Growth plan is overdue.*moves to Growth.*Customers can still book/);
    await sendRenewalReminders(now);
    expect(pushes()).toHaveLength(1);
  });

  it.each([
    ['more than 5 days ahead', 6 * DAY],
    ['more than 7 days overdue', -8 * DAY],
  ])('sends nothing %s', async (_label, offset) => {
    await setPaidUntil(new Date(now.getTime() + offset));
    await sendRenewalReminders(now);
    expect(pushes()).toEqual([]);
  });

  it('skips a business that never paid', async () => {
    await setPaidUntil(null);
    await sendRenewalReminders(now);
    expect(pushes()).toEqual([]);
  });

  it('asks for the last payment amount, else the plan price', async () => {
    expect(await renewalAmountMinor(id, 'pro')).toBe(699_900);
    expect(await renewalAmountMinor(id, null)).toBe(399_900);
    const payment = (amountMinor: number, daysAgo: number) => ({
      businessId: id,
      amountMinor,
      method: 'raast',
      transactionId: `REN-${stamp}-${amountMinor}`,
      receivedAt: new Date(now.getTime() - daysAgo * DAY),
      periodStart: now,
      periodEnd: now,
      recordedBy: 'test',
    });
    // A yearly payment, then a refund: the refund is not the price.
    await SubscriptionPayment.create([payment(7_198_800, 10), payment(-100_000, 1)]);
    expect(await renewalAmountMinor(id, 'pro')).toBe(7_198_800);
  });

  it('waits for waking hours in the business timezone, then sends', async () => {
    await setPaidUntil(new Date(now.getTime() + 2 * DAY));
    // 22:00 UTC is 03:00 in Karachi.
    const night = new Date(now.getTime() + 15 * 60 * 60 * 1000);
    await sendRenewalReminders(night);
    expect(pushes()).toEqual([]);
    expect((await Business.findById(id).lean())?.renewalReminders?.due).toBeNull();

    // The same instant is 17:00 in New York: a business there is reminded.
    await Business.updateOne({ _id: id }, { $set: { timezone: 'America/New_York' } });
    await sendRenewalReminders(night);
    expect(pushes()).toHaveLength(1);
    await Business.updateOne({ _id: id }, { $set: { timezone: 'Asia/Karachi' } });
  });

  it('never double-sends when two ticks overlap', async () => {
    await setPaidUntil(new Date(now.getTime() + DAY));
    await Promise.all([sendRenewalReminders(now), sendRenewalReminders(now), sendRenewalReminders(now)]);
    expect(pushes()).toHaveLength(1);
  });
});
