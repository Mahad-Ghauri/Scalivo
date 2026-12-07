import type { RequestHandler, Response } from 'express';
import {
  PLANS,
  effectivePlan,
  planFor,
  planIncludes,
  type PlanFeature,
  type PlanRequiredError,
  type PlanState,
  type PlanSummary,
} from '@scalivo/shared';
import { Booking } from '../models/Booking.js';
import { Business } from '../models/Business.js';
import { Campaign } from '../models/Campaign.js';
import { Staff } from '../models/Staff.js';
import { toBusinessLocal } from '../lib/time.js';
import { param } from '../http/params.js';

/**
 * Plan enforcement. The table itself lives in shared/constants/plans.ts.
 *
 * Everything here answers 402 Payment Required with a `PlanRequiredError` body,
 * so a client can tell "upgrade to unlock" apart from every other refusal.
 */

const FEATURE_COPY: Record<PlanFeature, string> = {
  sequences: 'Booking several treatments as one visit',
  deposits: 'Deposits',
  dailyBriefing: 'The daily briefing',
  calendarFeed: 'The live calendar feed',
  auditReport: 'The PDF activity report',
  boost: 'Marketplace boost',
  multiBranch: 'Adding another branch',
};

export async function loadPlanState(businessId: string): Promise<PlanState | null> {
  const business = await Business.findById(businessId)
    .select('plan trialEndsAt')
    .lean()
    .maxTimeMS(5000);
  return business ? { plan: business.plan ?? null, trialEndsAt: business.trialEndsAt ?? null } : null;
}

export async function businessHasFeature(
  businessId: string,
  feature: PlanFeature,
  now = new Date(),
): Promise<boolean> {
  return planIncludes(await loadPlanState(businessId), feature, now);
}

export function featureRequired(feature: PlanFeature): PlanRequiredError {
  const required = planFor(feature);
  return {
    error: `${FEATURE_COPY[feature]} is part of the ${PLANS[required].name} plan. Upgrade to use it.`,
    reason: 'plan_required',
    feature,
    requiredPlan: required,
  };
}

export function refuseFeature(res: Response, feature: PlanFeature): void {
  res.status(402).json(featureRequired(feature));
}

export function refuseLimit(res: Response, limit: 'staff' | 'campaignMessages', error: string): void {
  const body: PlanRequiredError = { error, reason: 'plan_limit', limit, requiredPlan: 'pro' };
  res.status(402).json(body);
}

/**
 * Route guard. Place after `requireTenant()`: it trusts the businessId param.
 * A business that no longer exists is left to the handler's own 404.
 */
export function requireFeature(feature: PlanFeature, paramName = 'businessId'): RequestHandler {
  return async (req, res, next) => {
    const state = await loadPlanState(param(req, paramName));
    if (state && !planIncludes(state, feature)) {
      refuseFeature(res, feature);
      return;
    }
    next();
  };
}

/** The current calendar month in the business's zone, as UTC bounds. */
export function monthBounds(timezone: string, now = new Date()) {
  const local = toBusinessLocal(now, timezone).startOf('month');
  return {
    label: local.toFormat('yyyy-LL'),
    start: local.toJSDate(),
    end: local.plus({ months: 1 }).toJSDate(),
  };
}

/**
 * Campaign recipients claimed this month. Counts what each campaign was created
 * for, not what it managed to send, so a cancelled campaign still uses its
 * allowance: the cap protects the WhatsApp number from volume, and an owner who
 * could cancel and re-send would get around it.
 */
export async function campaignMessagesThisMonth(businessId: string, timezone: string, now = new Date()) {
  const { start, end } = monthBounds(timezone, now);
  const [row] = await Campaign.aggregate<{ total: number }>([
    { $match: { businessId, createdAt: { $gte: start, $lt: end } } },
    { $group: { _id: null, total: { $sum: '$recipients' } } },
  ]);
  return row?.total ?? 0;
}

export const activeStaffCount = (businessId: string) =>
  Staff.countDocuments({ businessId, active: true }).maxTimeMS(5000);

export async function planSummary(businessId: string, now = new Date()): Promise<PlanSummary | null> {
  const business = await Business.findById(businessId)
    .select('plan trialEndsAt timezone')
    .lean()
    .maxTimeMS(5000);
  if (!business) return null;

  const timezone = business.timezone ?? 'Asia/Karachi';
  const { label, start, end } = monthBounds(timezone, now);
  const [bookings, campaignMessages, activeStaff] = await Promise.all([
    Booking.countDocuments({ businessId, createdAt: { $gte: start, $lt: end } }).maxTimeMS(5000),
    campaignMessagesThisMonth(businessId, timezone, now),
    activeStaffCount(businessId),
  ]);

  const state = { plan: business.plan ?? null, trialEndsAt: business.trialEndsAt ?? null };
  const effective = effectivePlan(state, now);
  const limits = PLANS[effective];
  return {
    plan: state.plan,
    effectivePlan: effective,
    trialEndsAt: state.trialEndsAt ? state.trialEndsAt.toISOString() : null,
    trialActive: Boolean(state.trialEndsAt && state.trialEndsAt.getTime() > now.getTime()),
    limits,
    usage: { month: label, bookings, campaignMessages, activeStaff },
    overBookingAllowance: limits.monthlyBookings !== null && bookings > limits.monthlyBookings,
  };
}
