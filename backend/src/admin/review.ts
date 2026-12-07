import type { Router } from 'express';
import { z } from 'zod';
import { BOOKING_STATUS, DELIVERY_STATUS, PLAN, PLANS, effectivePlan } from '@scalivo/shared';
import { monthBounds } from '../billing/plan.js';
import { Booking } from '../models/Booking.js';
import { Business } from '../models/Business.js';
import { Notification } from '../models/Notification.js';
import { DAY_MS, objectId, parse } from './support.js';

/**
 * The weekly review (admin/ADMIN_RESPONSIBILITIES.md §7): what went wrong
 * across every business in the last few days, on one page.
 *
 *  - failed messages: WhatsApp sends that never went out;
 *  - unconfirmed bookings: the owner was alerted that a reminded customer was
 *    silent or could not be reached (notifications/escalation.ts);
 *  - over allowance: this month's bookings past the plan's soft allowance,
 *    which is a sales lead for Pro, not a problem;
 *  - grace ended: still on Pro a week after the paid period ran out, so the
 *    admin should move them to Growth (§1.5).
 *
 * Each list is capped; the review is a to-do list, not a report.
 */

const LIMIT = 50;
const GRACE_DAYS = 7;
/** Months are counted in Pakistan time, which is every business today. */
const TIMEZONE = 'Asia/Karachi';
const MAX_TIME_MS = 10_000;

const reviewQuery = z.object({ days: z.coerce.number().int().min(1).max(31).default(7) });

/** The smallest soft allowance any plan has: nobody under it can be over theirs. */
const SMALLEST_ALLOWANCE = Math.min(
  ...Object.values(PLANS).flatMap((p) => (p.monthlyBookings === null ? [] : [p.monthlyBookings])),
);

async function businessNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)].filter(objectId);
  if (unique.length === 0) return new Map();
  const rows = await Business.find({ _id: { $in: unique } }).select('name').lean();
  return new Map(rows.map((b) => [String(b._id), b.name]));
}

function failedMessages(since: Date) {
  return Notification.aggregate<{ _id: string; count: number; lastError: string | null; lastAt: Date }>([
    { $match: { status: DELIVERY_STATUS.FAILED, scheduledFor: { $gte: since } } },
    { $sort: { scheduledFor: -1 } },
    {
      $group: {
        _id: '$businessId',
        count: { $sum: 1 },
        lastError: { $first: '$lastError' },
        lastAt: { $first: '$scheduledFor' },
      },
    },
    { $sort: { count: -1, _id: 1 } },
    { $limit: LIMIT },
  ]).option({ maxTimeMS: MAX_TIME_MS });
}

function unconfirmedBookings(since: Date) {
  const alerted = (field: string) => ({ $cond: [{ $gte: [`$${field}`, since] }, 1, 0] });
  return Booking.aggregate<{ _id: string; unconfirmed: number; undelivered: number; noShows: number }>([
    { $match: { $or: [{ unconfirmedAlertAt: { $gte: since } }, { undeliveredAlertAt: { $gte: since } }] } },
    {
      $group: {
        _id: '$businessId',
        unconfirmed: { $sum: alerted('unconfirmedAlertAt') },
        undelivered: { $sum: alerted('undeliveredAlertAt') },
        noShows: { $sum: { $cond: [{ $eq: ['$status', BOOKING_STATUS.NO_SHOW] }, 1, 0] } },
      },
    },
    { $addFields: { total: { $add: ['$unconfirmed', '$undelivered'] } } },
    { $sort: { total: -1, _id: 1 } },
    { $limit: LIMIT },
  ]).option({ maxTimeMS: MAX_TIME_MS });
}

async function overAllowance(now: Date) {
  const { label, start, end } = monthBounds(TIMEZONE, now);
  // Same count as planSummary: bookings created this month, whatever became of them.
  const counts = await Booking.aggregate<{ _id: string; bookings: number }>([
    { $match: { createdAt: { $gte: start, $lt: end } } },
    { $group: { _id: '$businessId', bookings: { $sum: 1 } } },
    { $match: { bookings: { $gt: SMALLEST_ALLOWANCE } } },
  ]).option({ maxTimeMS: MAX_TIME_MS });
  if (counts.length === 0) return [];

  const plans = await Business.find({ _id: { $in: counts.map((c) => c._id).filter(objectId) } })
    .select('plan trialEndsAt')
    .lean();
  const byId = new Map(plans.map((b) => [String(b._id), b]));
  return counts
    .flatMap((c) => {
      const business = byId.get(c._id);
      if (!business) return [];
      const plan = effectivePlan({ plan: business.plan ?? null, trialEndsAt: business.trialEndsAt ?? null }, now);
      const allowance = PLANS[plan].monthlyBookings;
      return allowance !== null && c.bookings > allowance
        ? [{ businessId: c._id, plan, bookings: c.bookings, allowance, month: label }]
        : [];
    })
    .sort((a, b) => b.bookings - b.allowance - (a.bookings - a.allowance))
    .slice(0, LIMIT);
}

function graceEnded(now: Date) {
  return Business.find({ plan: PLAN.PRO, paidUntil: { $ne: null, $lt: new Date(now.getTime() - GRACE_DAYS * DAY_MS) } })
    .select('plan paidUntil')
    .sort({ paidUntil: 1, _id: 1 })
    .limit(LIMIT)
    .maxTimeMS(MAX_TIME_MS)
    .lean();
}

export function mountReviewRoutes(router: Router): void {
  router.get('/review', async (req, res) => {
    const query = parse(reviewQuery, req.query, res);
    if (!query) return;
    const now = new Date();
    const since = new Date(now.getTime() - query.days * DAY_MS);

    const [failed, unconfirmed, over, grace] = await Promise.all([
      failedMessages(since),
      unconfirmedBookings(since),
      overAllowance(now),
      graceEnded(now),
    ]);
    const names = await businessNames([
      ...failed.map((f) => f._id),
      ...unconfirmed.map((u) => u._id),
      ...over.map((o) => o.businessId),
      ...grace.map((g) => String(g._id)),
    ]);
    const name = (id: string) => names.get(id) ?? null;

    res.json({
      days: query.days,
      since,
      failedMessages: failed.map((f) => ({
        businessId: f._id,
        businessName: name(f._id),
        count: f.count,
        lastError: f.lastError ?? null,
        lastAt: f.lastAt,
      })),
      unconfirmedBookings: unconfirmed.map((u) => ({
        businessId: u._id,
        businessName: name(u._id),
        unconfirmed: u.unconfirmed,
        undelivered: u.undelivered,
        noShows: u.noShows,
      })),
      overAllowance: over.map((o) => ({ ...o, businessName: name(o.businessId) })),
      graceEnded: grace.map((g) => ({
        businessId: String(g._id),
        businessName: name(String(g._id)),
        plan: g.plan,
        paidUntil: g.paidUntil,
      })),
    });
  });
}
