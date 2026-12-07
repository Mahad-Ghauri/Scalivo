import { PLAN, PLANS } from '@scalivo/shared';
import { logger } from '../lib/logger.js';
import { Booking } from '../models/Booking.js';
import { Business } from '../models/Business.js';
import { setupChecklist } from '../onboarding/readiness.js';
import { allowanceReached, setupUnfinished, trialEnded, trialEnding } from '../push/account-events.js';
import { pushToOwners } from '../push/fcm.js';
import { isWakingHour } from '../push/quiet-hours.js';
import { monthBounds } from './plan.js';

/**
 * Account pushes a job decides to send (docs/NOTIFICATIONS_PLAN.md §4):
 *  - the Pro trial ends in 3 days, in 1 day, and has ended;
 *  - this month's booking allowance is 80% used, and reached;
 *  - setup is still unfinished 1 and 3 days after sign-up.
 *
 * Each goes once (a marker in `Business.accountNotices`, claimed with a
 * conditional update before the push) and only in waking hours in the
 * business's timezone. Waking hours are checked before the claim, so a stage
 * that falls at night is sent the next morning instead of being lost.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;
const BATCH = 500;
/** An ended trial older than this is not announced: the owner has long noticed. */
const ENDED_WINDOW_DAYS = 3;
/** Setup nudges stop after a week; an abandoned sign-up is not nagged forever. */
const SETUP_WINDOW_DAYS = 7;

type Notice = keyof NonNullable<Awaited<ReturnType<typeof candidates>>[number]['accountNotices']>;

const candidates = (filter: Record<string, unknown>) =>
  Business.find(filter)
    .select('plan trialEndsAt timezone createdAt accountNotices')
    .limit(BATCH)
    .lean();

/** Flips the marker from anything but `value` to `value`; true for exactly one caller. */
async function claim(businessId: unknown, notice: Notice, value: Date | string): Promise<boolean> {
  const field = `accountNotices.${notice}`;
  const result = await Business.updateOne({ _id: businessId, [field]: { $ne: value } }, { $set: { [field]: value } });
  return result.modifiedCount === 1;
}

const timezoneOf = (b: { timezone?: string | null }) => b.timezone ?? 'Asia/Karachi';

/* ── trial ── */

/**
 * Only Growth businesses: a trial on a Pro (or legacy, plan null) business
 * changes nothing when it ends, so there is nothing to warn about.
 */
async function trialNotices(now: Date) {
  let sent = 0;
  const stages = [
    { notice: 'trialThreeDays', window: { $gt: new Date(now.getTime() + DAY_MS), $lte: new Date(now.getTime() + 3 * DAY_MS) }, days: 3 },
    { notice: 'trialOneDay', window: { $gt: now, $lte: new Date(now.getTime() + DAY_MS) }, days: 1 },
    { notice: 'trialEnded', window: { $gt: new Date(now.getTime() - ENDED_WINDOW_DAYS * DAY_MS), $lte: now }, days: 0 },
  ] as const;

  for (const stage of stages) {
    for (const b of await candidates({ plan: PLAN.GROWTH, trialEndsAt: stage.window })) {
      const trialEndsAt = b.trialEndsAt!;
      if (b.accountNotices?.[stage.notice]?.getTime() === trialEndsAt.getTime()) continue;
      if (!isWakingHour(timezoneOf(b), now)) continue;
      if (!(await claim(b._id, stage.notice, trialEndsAt))) continue;
      const businessId = String(b._id);
      await pushToOwners(
        businessId,
        stage.days === 0 ? trialEnded({ businessId }) : trialEnding({ businessId, trialEndsAt, timezone: timezoneOf(b), days: stage.days }),
      );
      sent += 1;
    }
  }
  return sent;
}

/* ── booking allowance ── */

/**
 * Growth businesses whose trial is over (a trial is Pro, which has no
 * allowance). Counted like planSummary: bookings created this calendar month
 * in the business's zone. Reaching 100% before the 80% notice went out sends
 * only the 100% one.
 */
async function allowanceNotices(now: Date) {
  const allowance = PLANS.growth.monthlyBookings;
  if (allowance === null) return 0;
  let sent = 0;
  const businesses = await candidates({
    plan: PLAN.GROWTH,
    $or: [{ trialEndsAt: null }, { trialEndsAt: { $lte: now } }],
  });
  for (const b of businesses) {
    const timezone = timezoneOf(b);
    const { label, start, end } = monthBounds(timezone, now);
    if (b.accountNotices?.allowance100 === label) continue;
    if (!isWakingHour(timezone, now)) continue;
    const businessId = String(b._id);
    const bookings = await Booking.countDocuments({ businessId, createdAt: { $gte: start, $lt: end } }).maxTimeMS(5000);

    const full = bookings >= allowance;
    if (!full && (bookings < 0.8 * allowance || b.accountNotices?.allowance80 === label)) continue;
    if (!(await claim(b._id, full ? 'allowance100' : 'allowance80', label))) continue;
    // Reaching 100% first also settles the 80% notice for this month.
    if (full) await Business.updateOne({ _id: b._id }, { $set: { 'accountNotices.allowance80': label } });
    await pushToOwners(businessId, allowanceReached({ businessId, bookings, allowance, month: label, full }));
    sent += 1;
  }
  if (businesses.length === BATCH) logger.warn('allowance notices: batch full, rest next tick');
  return sent;
}

/* ── setup ── */

async function setupNotices(now: Date) {
  let sent = 0;
  const stages = [
    { notice: 'setupDay1', from: 1, to: 3, days: 1 },
    { notice: 'setupDay3', from: 3, to: SETUP_WINDOW_DAYS, days: 3 },
  ] as const;
  for (const stage of stages) {
    const createdAt = { $lte: new Date(now.getTime() - stage.from * DAY_MS), $gt: new Date(now.getTime() - stage.to * DAY_MS) };
    for (const b of await candidates({ createdAt, [`accountNotices.${stage.notice}`]: null })) {
      if (!isWakingHour(timezoneOf(b), now)) continue;
      const businessId = String(b._id);
      // Checked before the claim: a business that finishes setup is simply never claimed.
      const checklist = await setupChecklist(businessId);
      if (checklist.bookable) continue;
      if (!(await claim(b._id, stage.notice, now))) continue;
      const next = checklist.steps.find((s) => !s.done)?.detail ?? null;
      await pushToOwners(businessId, setupUnfinished({ businessId, nextStep: next, days: stage.days }));
      sent += 1;
    }
  }
  return sent;
}

export async function sendLifecycleNotices(now = new Date()): Promise<{ trial: number; allowance: number; setup: number }> {
  const trial = await trialNotices(now);
  const allowance = await allowanceNotices(now);
  const setup = await setupNotices(now);
  if (trial || allowance || setup) logger.info({ trial, allowance, setup }, 'account notices sent');
  return { trial, allowance, setup };
}

export function startLifecycleNoticeJob(): () => void {
  const run = () => {
    sendLifecycleNotices().catch((err) => logger.error({ err }, 'account notices failed'));
  };
  const timer = setInterval(run, HOUR_MS);
  timer.unref();
  return () => clearInterval(timer);
}
