import { PLANS, type Plan } from '@scalivo/shared';
import { logger } from '../lib/logger.js';
import { Business } from '../models/Business.js';
import { SubscriptionPayment } from '../models/SubscriptionPayment.js';
import { GRACE_DAYS, renewalDue, renewalOverdue } from '../push/account-events.js';
import { pushToOwners } from '../push/fcm.js';
import { isWakingHour } from '../push/quiet-hours.js';

/**
 * Renewal reminders (admin/ADMIN_RESPONSIBILITIES.md §1.5), as a push to the
 * owner's devices:
 *  - due: in the 5 days before the paid period ends;
 *  - grace: once in the 7-day grace period after it ends unpaid.
 *
 * Sent only in waking hours in the business's own timezone; outside them the
 * stage is left unclaimed and the next hourly tick tries again.
 *
 * Moving an unpaid business to Growth when grace ends stays a manual admin
 * step. Businesses that never paid (trials, pilots) get nothing.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const DUE_DAYS = 5;
const BATCH = 500;
const INTERVAL_MS = 60 * 60 * 1000;

/** What the owner is asked to pay: their last payment, else the plan's monthly price. */
export async function renewalAmountMinor(businessId: string, plan: string | null | undefined): Promise<number> {
  const last = await SubscriptionPayment.findOne({ businessId, amountMinor: { $gt: 0 } })
    .sort({ receivedAt: -1, _id: -1 })
    .select('amountMinor')
    .lean();
  return last?.amountMinor ?? PLANS[(plan as Plan) in PLANS ? (plan as Plan) : 'growth'].priceMonthlyMinor;
}

type Stage = 'due' | 'grace';

async function remind(stage: Stage, now: Date): Promise<number> {
  const window =
    stage === 'due'
      ? { $gt: now, $lte: new Date(now.getTime() + DUE_DAYS * DAY_MS) }
      : { $gte: new Date(now.getTime() - GRACE_DAYS * DAY_MS), $lte: now };
  const businesses = await Business.find({ paidUntil: window })
    .select('plan paidUntil renewalReminders timezone')
    .limit(BATCH)
    .lean();

  let sent = 0;
  for (const b of businesses) {
    const paidUntil = b.paidUntil!;
    if (b.renewalReminders?.[stage]?.getTime() === paidUntil.getTime()) continue;
    const timezone = b.timezone ?? 'Asia/Karachi';
    // Before the claim, so a stage skipped at night is still unclaimed next tick.
    if (!isWakingHour(timezone, now)) continue;
    // The claim: only the tick that flips the marker sends, so overlapping
    // ticks or instances never remind twice.
    const claimed = await Business.updateOne(
      { _id: b._id, paidUntil, [`renewalReminders.${stage}`]: { $ne: paidUntil } },
      { $set: { [`renewalReminders.${stage}`]: paidUntil } },
    );
    if (claimed.modifiedCount !== 1) continue;

    const businessId = String(b._id);
    const args = { businessId, plan: b.plan, amountMinor: await renewalAmountMinor(businessId, b.plan), paidUntil, timezone };
    await pushToOwners(businessId, stage === 'due' ? renewalDue(args) : renewalOverdue(args));
    sent += 1;
  }
  if (businesses.length === BATCH) logger.warn({ stage }, 'renewal reminders: batch full, rest next tick');
  return sent;
}

export async function sendRenewalReminders(now = new Date()): Promise<{ due: number; grace: number }> {
  const due = await remind('due', now);
  const grace = await remind('grace', now);
  if (due || grace) logger.info({ due, grace }, 'renewal reminders sent');
  return { due, grace };
}

export function startRenewalReminderJob(): () => void {
  const run = () => {
    sendRenewalReminders().catch((err) => logger.error({ err }, 'renewal reminders failed'));
  };
  const timer = setInterval(run, INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
