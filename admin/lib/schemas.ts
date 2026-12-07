import { z } from 'zod';

/**
 * The admin API's responses (backend/src/admin/routes.ts), validated at the
 * boundary so a page never renders a shape it did not expect.
 */

const date = z.coerce.date();
const nullableDate = date.nullable();

export const PLANS = ['growth', 'pro'] as const;
export const PAYMENT_METHODS = ['bank_transfer', 'raast', 'jazzcash', 'easypaisa', 'cash'] as const;
export const BUSINESS_FILTERS = ['all', 'whatsapp_down', 'trial_ending', 'overdue', 'unpublished'] as const;
export const REVIEW_FILTERS = ['low', 'all', 'hidden'] as const;

export type BusinessFilter = (typeof BUSINESS_FILTERS)[number];
export type ReviewFilter = (typeof REVIEW_FILTERS)[number];

const paged = { page: z.number().int(), pageSize: z.number().int(), total: z.number().int() };
const moderation = z.object({ at: date, reason: z.string() }).nullable();

export const overviewSchema = z.object({
  businesses: z.number(),
  whatsappDown: z.number(),
  trialsEnding: z.number(),
  overdue: z.number(),
  lowReviewsThisWeek: z.number(),
});

export const businessSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  category: z.string(),
  city: z.string().nullable(),
  plan: z.enum(PLANS).nullable(),
  trialEndsAt: nullableDate,
  paidUntil: nullableDate,
  published: z.boolean(),
  listingRemoved: moderation,
  whatsappStatus: z.string(),
  whatsappSince: nullableDate,
  owner: z.object({ email: z.string(), name: z.string().nullable() }).nullable(),
  createdAt: nullableDate,
});
export type Business = z.infer<typeof businessSchema>;

export const businessListSchema = z.object({ businesses: z.array(businessSchema), ...paged });

export const paymentSchema = z.object({
  id: z.string(),
  businessId: z.string(),
  amountMinor: z.number().int(),
  method: z.enum(PAYMENT_METHODS),
  transactionId: z.string(),
  receivedAt: date,
  periodStart: date,
  periodEnd: date,
  note: z.string().nullable(),
  recordedBy: z.string(),
});
export type Payment = z.infer<typeof paymentSchema>;

export const paymentListSchema = z.object({
  payments: z.array(paymentSchema.extend({ businessName: z.string().nullable() })),
  ...paged,
});

export const actionSchema = z.object({
  id: z.string(),
  adminId: z.string(),
  action: z.string(),
  businessId: z.string().nullable(),
  targetId: z.string().nullable(),
  reason: z.string(),
  detail: z.unknown(),
  createdAt: nullableDate,
});
export type AdminAction = z.infer<typeof actionSchema>;

export const actionListSchema = z.object({
  actions: z.array(actionSchema.extend({ businessName: z.string().nullable(), adminEmail: z.string().nullable() })),
  ...paged,
});

export const planSummarySchema = z.object({
  plan: z.enum(PLANS).nullable(),
  effectivePlan: z.enum(PLANS),
  trialEndsAt: nullableDate,
  trialActive: z.boolean(),
  usage: z.object({
    month: z.string(),
    bookings: z.number(),
    campaignMessages: z.number(),
    activeStaff: z.number(),
  }),
  overBookingAllowance: z.boolean(),
});

export const businessDetailSchema = z.object({
  business: businessSchema,
  plan: planSummarySchema.nullable(),
  payments: z.array(paymentSchema),
  actions: z.array(actionSchema),
});

export const reviewSchema = z.object({
  id: z.string(),
  businessId: z.string(),
  businessName: z.string().nullable(),
  authorName: z.string(),
  rating: z.number().int().min(1).max(5),
  comment: z.string(),
  serviceName: z.string().nullable(),
  published: z.boolean(),
  hiddenByAdmin: moderation,
  createdAt: date,
});
export const reviewListSchema = z.object({ reviews: z.array(reviewSchema), ...paged });

/** Writes that answer 204. */
export const noContent = z.null();
