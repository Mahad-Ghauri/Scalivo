import { PLANS, type Plan, type PlanFeature } from '@scalivo/shared';
import { formatPrice } from '../whatsapp/messages.js';
import { PUSH_CHANNEL, type PushMessage } from './fcm.js';

/**
 * Copy for every "Account and billing" push (docs/NOTIFICATIONS_PLAN.md §4):
 * billing, trial, plan, allowance, setup, and notices from Scalivo's admins.
 * Pure, so the wording is tested without a database or Firebase.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
export const GRACE_DAYS = 7;

type Account = Omit<PushMessage, 'channel'> & { channel: typeof PUSH_CHANNEL.ACCOUNT };
type Notice = Omit<PushMessage, 'channel'> & { channel: PushMessage['channel'] };

const account = (message: Omit<Account, 'channel'>): Account => ({ ...message, channel: PUSH_CHANNEL.ACCOUNT });

/** "7 Jan" in the business's own timezone. */
export const dayMonth = (d: Date, timezone: string) =>
  d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: timezone });

const planName = (plan: string | null | undefined) => PLANS[(plan as Plan) in PLANS ? (plan as Plan) : 'growth'].name;

/* ── renewals ── */

export function renewalDue(args: { businessId: string; plan: string | null | undefined; amountMinor: number; paidUntil: Date; timezone: string }): Account {
  return account({
    kind: 'billing.due',
    route: '/plan',
    collapseKey: `renewal:${args.businessId}`,
    title: `Scalivo payment due ${dayMonth(args.paidUntil, args.timezone)}`,
    body: `${formatPrice(args.amountMinor)} for your ${planName(args.plan)} plan. Pay by bank transfer, Raast, JazzCash or Easypaisa, then send the transaction ID to Scalivo on WhatsApp.`,
  });
}

export function renewalOverdue(args: { businessId: string; plan: string | null | undefined; amountMinor: number; paidUntil: Date; timezone: string }): Account {
  const growthOn = new Date(args.paidUntil.getTime() + GRACE_DAYS * DAY_MS);
  return account({
    kind: 'billing.overdue',
    route: '/plan',
    collapseKey: `renewal:${args.businessId}`,
    title: 'Scalivo payment overdue',
    body: `${formatPrice(args.amountMinor)} for your ${planName(args.plan)} plan is overdue. If it is not paid by ${dayMonth(growthOn, args.timezone)}, the business moves to Growth. Customers can still book.`,
  });
}

/* ── trial ── */

const FEATURE_LABEL: Record<PlanFeature, string> = {
  sequences: 'multi-service bookings',
  deposits: 'deposits',
  dailyBriefing: 'daily briefings',
  calendarFeed: 'the calendar feed',
  auditReport: 'the audit report',
  boost: 'listing boosts',
  multiBranch: 'extra branches',
};

/** Pro features Growth does not have, in plain words. */
export function featuresLostOnGrowth(): string[] {
  return (Object.keys(FEATURE_LABEL) as PlanFeature[])
    .filter((f) => PLANS.pro.features[f] && !PLANS.growth.features[f])
    .map((f) => FEATURE_LABEL[f]);
}

const list = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;

export function trialEnding(args: { businessId: string; trialEndsAt: Date; timezone: string; days: 1 | 3 }): Account {
  return account({
    kind: 'trial.ending',
    route: '/plan',
    collapseKey: `trial:${args.businessId}`,
    title: args.days === 1 ? 'Your Pro trial ends tomorrow' : 'Your Pro trial ends in 3 days',
    body: `On ${dayMonth(args.trialEndsAt, args.timezone)} the business moves to Growth unless you upgrade. Growth does not include ${list(featuresLostOnGrowth().slice(0, 3))}.`,
  });
}

export function trialEnded(args: { businessId: string }): Account {
  const growth = PLANS.growth;
  const limits = [
    growth.maxStaff !== null ? `up to ${growth.maxStaff} staff` : null,
    growth.monthlyBookings !== null ? `${growth.monthlyBookings} bookings a month` : null,
  ].filter((s): s is string => s !== null);
  return account({
    kind: 'trial.ended',
    route: '/plan',
    collapseKey: `trial:${args.businessId}`,
    title: 'Your Pro trial has ended',
    body: `You're on Growth now: ${list(limits)}, without ${list(featuresLostOnGrowth())}. Upgrade to Pro any time from Plan.`,
  });
}

/* ── allowance ── */

export function allowanceReached(args: { businessId: string; bookings: number; allowance: number; month: string; full: boolean }): Account {
  return account({
    kind: args.full ? 'allowance.reached' : 'allowance.approaching',
    route: '/plan',
    collapseKey: `allowance:${args.businessId}:${args.month}`,
    title: args.full ? 'Booking allowance reached' : 'Booking allowance 80% used',
    body: args.full
      ? `${args.bookings} of ${args.allowance} bookings this month. Customers can still book; Pro has no limit.`
      : `${args.bookings} of ${args.allowance} bookings used this month. Pro has no limit.`,
  });
}

/* ── setup ── */

export function setupUnfinished(args: { businessId: string; nextStep: string | null; days: 1 | 3 }): Account {
  return account({
    kind: 'setup.unfinished',
    route: '/setup',
    collapseKey: `setup:${args.businessId}`,
    title: args.days === 1 ? 'Customers can’t book you yet' : 'Finish setting up to take bookings',
    body: args.nextStep ? `Next step: ${args.nextStep}.` : 'A few setup steps are left before customers can book.',
  });
}

/* ── notices from Scalivo admins ── */

export function paymentRecorded(args: { amountMinor: number; paidUntil: Date | null; timezone: string }): Account {
  if (args.amountMinor < 0) {
    return account({
      kind: 'account.refund_recorded',
      route: '/plan',
      title: 'Refund recorded',
      body: `Scalivo recorded a refund of ${formatPrice(-args.amountMinor)}.`,
    });
  }
  return account({
    kind: 'account.payment_recorded',
    route: '/plan',
    title: 'Payment received',
    body: args.paidUntil
      ? `${formatPrice(args.amountMinor)} received. Paid until ${dayMonth(args.paidUntil, args.timezone)}. Thank you!`
      : `${formatPrice(args.amountMinor)} received. Thank you!`,
  });
}

export function planChanged(args: {
  from: string | null;
  to: string;
  /** undefined: trial left alone; null: ended; Date: ends then. */
  trialEndsAt: Date | null | undefined;
  timezone: string;
}): Account {
  const parts: string[] = [];
  if (args.from !== args.to) parts.push(`Your plan is now ${planName(args.to)}.`);
  if (args.trialEndsAt === null) parts.push('Your Pro trial has ended.');
  else if (args.trialEndsAt) parts.push(`Your Pro trial now runs until ${dayMonth(args.trialEndsAt, args.timezone)}.`);
  if (parts.length === 0) parts.push(`You are on the ${planName(args.to)} plan.`);
  return account({ kind: 'account.plan_changed', route: '/plan', title: 'Plan updated by Scalivo', body: parts.join(' ') });
}

export function listingChanged(args: { removed: boolean; reason: string }): Account {
  return args.removed
    ? account({
        kind: 'account.listing_removed',
        route: '/profile',
        title: 'Your marketplace listing was removed',
        body: `Scalivo removed your listing: ${args.reason}. Customers who have your WhatsApp number can still book. Contact Scalivo support to discuss it.`,
      })
    : account({
        kind: 'account.listing_restored',
        route: '/profile',
        title: 'Your listing can go live again',
        body: 'Scalivo lifted the block on your marketplace listing. Publish it again from your business profile when you are ready.',
      });
}

export function imageRemoved(args: { kind: string; reason: string }): Account {
  const what = args.kind === 'gallery' ? 'A gallery photo' : args.kind === 'logo' ? 'Your logo' : args.kind === 'cover' ? 'Your cover photo' : args.kind === 'staff' ? 'A staff photo' : 'A service photo';
  return account({
    kind: 'account.image_removed',
    route: '/photos',
    title: 'A photo was taken down',
    body: `${what} was removed by Scalivo: ${args.reason}. You can upload a different one.`,
  });
}

export function accessRemoved(args: { businessName: string }): Account {
  return account({
    kind: 'account.access_removed',
    title: 'Business access removed',
    body: `You no longer have access to ${args.businessName} on Scalivo. Contact Scalivo support if this is unexpected.`,
  });
}

/** On the bookings channel, beside the unhappy-review push it relates to. */
export function reviewHidden(args: { authorName: string; reason: string }): Notice {
  return {
    channel: PUSH_CHANNEL.BOOKINGS,
    kind: 'review.hidden',
    route: '/reviews',
    title: 'A review was hidden',
    body: `Scalivo hid ${args.authorName}'s review: ${args.reason}.`,
  };
}
