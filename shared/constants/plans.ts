/**
 * Subscription plans: the one table every client reads.
 *
 * The backend enforces it, the web dashboard and the Flutter app display it.
 * Change a number here and all three move together.
 *
 * Two rules shape it:
 * - The core booking loop is never gated. Both plans book, remind, confirm and
 *   collect reviews; a customer is never refused because of the owner's plan.
 * - The monthly booking allowance is SOFT: going over it is reported to the owner
 *   as a reason to upgrade, never enforced against a customer.
 */

export const PLAN = {
  GROWTH: 'growth',
  PRO: 'pro',
} as const;

export type Plan = (typeof PLAN)[keyof typeof PLAN];

/** Features only some plans include. Everything not listed here is on every plan. */
export const PLAN_FEATURE = {
  /** Two to five treatments booked as one visit. */
  SEQUENCES: 'sequences',
  /** Deposits collected before a booking is confirmed. */
  DEPOSITS: 'deposits',
  /** The 7am briefing. The Monday summary is on every plan. */
  DAILY_BRIEFING: 'dailyBriefing',
  /** The live iCal subscription. The CSV export is on every plan. */
  CALENDAR_FEED: 'calendarFeed',
  /** The activity report as PDF. */
  AUDIT_REPORT: 'auditReport',
  /** Paid placement in the marketplace. */
  BOOST: 'boost',
  /** Adding a further business (branch) under the same owner. */
  MULTI_BRANCH: 'multiBranch',
} as const;

export type PlanFeature = (typeof PLAN_FEATURE)[keyof typeof PLAN_FEATURE];

export interface PlanDefinition {
  name: string;
  /** Monthly price in minor units (paisa). */
  priceMonthlyMinor: number;
  /** Per-month price when billed yearly, in minor units. */
  priceYearlyMonthlyMinor: number;
  /** Active staff. null = unlimited. */
  maxStaff: number | null;
  /** Soft allowance; null = unlimited (fair use). */
  monthlyBookings: number | null;
  /** Hard cap on campaign (broadcast) recipients per calendar month. */
  monthlyCampaignMessages: number;
  features: Record<PlanFeature, boolean>;
}

export const PLANS: Record<Plan, PlanDefinition> = {
  growth: {
    name: 'Growth',
    priceMonthlyMinor: 399_900,
    priceYearlyMonthlyMinor: 350_000,
    maxStaff: 5,
    monthlyBookings: 600,
    monthlyCampaignMessages: 300,
    features: {
      sequences: false,
      deposits: false,
      dailyBriefing: false,
      calendarFeed: false,
      auditReport: false,
      boost: false,
      multiBranch: false,
    },
  },
  pro: {
    name: 'Pro',
    priceMonthlyMinor: 699_900,
    priceYearlyMonthlyMinor: 599_900,
    maxStaff: null,
    monthlyBookings: null,
    monthlyCampaignMessages: 1_500,
    features: {
      sequences: true,
      deposits: true,
      dailyBriefing: true,
      calendarFeed: true,
      auditReport: true,
      boost: true,
      multiBranch: true,
    },
  },
};

/** New sign-ups start on Growth with this many days of Pro. */
export const TRIAL_DAYS = 14;

/** What a business pays for, as stored. `plan: null` = created before plans existed. */
export interface PlanState {
  plan?: Plan | null | undefined;
  trialEndsAt?: Date | string | null | undefined;
}

/**
 * The plan a business is treated as having right now.
 *
 * - No plan recorded: the business predates subscriptions (the pilots), so it
 *   keeps everything it already had. This also keeps old data working.
 * - A trial that has not ended: Pro.
 * - Otherwise: the plan it is on.
 */
export function effectivePlan(state: PlanState | null | undefined, now: Date = new Date()): Plan {
  if (!state?.plan) return PLAN.PRO;
  if (state.trialEndsAt && new Date(state.trialEndsAt).getTime() > now.getTime()) return PLAN.PRO;
  return state.plan;
}

export function planIncludes(
  state: PlanState | null | undefined,
  feature: PlanFeature,
  now: Date = new Date(),
): boolean {
  return PLANS[effectivePlan(state, now)].features[feature];
}

/** The cheapest plan with a feature, for "upgrade to X" messages. */
export function planFor(feature: PlanFeature): Plan {
  return (Object.keys(PLANS) as Plan[]).find((plan) => PLANS[plan].features[feature]) ?? PLAN.PRO;
}

/** What `GET /businesses/:id/plan` returns. */
export interface PlanSummary {
  plan: Plan | null;
  effectivePlan: Plan;
  trialEndsAt: string | null;
  trialActive: boolean;
  limits: PlanDefinition;
  usage: {
    month: string;
    bookings: number;
    campaignMessages: number;
    activeStaff: number;
  };
  /** True when the soft booking allowance is exceeded this month. */
  overBookingAllowance: boolean;
}

/** The body of every 402 the API sends for a plan limit. */
export interface PlanRequiredError {
  error: string;
  reason: 'plan_required' | 'plan_limit';
  feature?: PlanFeature;
  limit?: 'staff' | 'campaignMessages';
  requiredPlan: Plan;
}
