import { z } from 'zod';

/**
 * The admin API's responses (backend/src/admin/routes.ts), validated at the
 * boundary so a page never renders a shape it did not expect.
 */

const date = z.coerce.date();
const nullableDate = date.nullable();

export const PLANS = ['growth', 'pro'] as const;
export const PAYMENT_METHODS = ['bank_transfer', 'raast', 'jazzcash', 'easypaisa', 'cash'] as const;
export const BUSINESS_FILTERS = [
  'all',
  'whatsapp_down',
  'trial_ending',
  'renewal_due',
  'in_grace',
  'overdue',
  'unpublished',
] as const;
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
  /** Paid period ends within 5 days. */
  renewalsDue: z.number().default(0),
  /** Paid period ended within the last 7 days and nothing has arrived. */
  inGrace: z.number().default(0),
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
  /** The business's WhatsApp number, E.164 digits without '+'. */
  whatsappPhone: z.string().nullable().default(null),
  /** The paidUntil each automatic renewal push was sent for. */
  renewalReminders: z.object({ due: nullableDate, grace: nullableDate }).nullable().default(null),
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

export const ownerSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  disabled: moderation,
  createdAt: date,
});
export type Owner = z.infer<typeof ownerSchema>;

export const businessDetailSchema = z.object({
  business: businessSchema,
  owners: z.array(ownerSchema),
  /** What the owner pays per period; null when they have never paid. */
  renewal: z.object({ amountMinor: z.number().int() }).nullable().default(null),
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

/** GET /admin/review: the weekly review (ADMIN_RESPONSIBILITIES.md §7). */
const reviewBusiness = { businessId: z.string(), businessName: z.string().nullable() };
export const weeklyReviewSchema = z.object({
  days: z.number().int(),
  since: date,
  failedMessages: z.array(z.object({ ...reviewBusiness, count: z.number(), lastError: z.string().nullable(), lastAt: date })),
  unconfirmedBookings: z.array(
    z.object({ ...reviewBusiness, unconfirmed: z.number(), undelivered: z.number(), noShows: z.number() }),
  ),
  overAllowance: z.array(
    z.object({ ...reviewBusiness, plan: z.string().nullable(), bookings: z.number(), allowance: z.number(), month: z.string() }),
  ),
  graceEnded: z.array(z.object({ ...reviewBusiness, plan: z.string().nullable(), paidUntil: date })),
});
export type WeeklyReview = z.infer<typeof weeklyReviewSchema>;
export const REVIEW_DAYS = [7, 14, 30] as const;

/** A one-time password link, shown to the admin once. */
export const passwordLinkSchema = z.object({ url: z.string().url(), expiresAt: date });

export const transferSchema = z.object({ owners: z.array(ownerSchema), setupLink: passwordLinkSchema.nullable() });

export const customerSchema = z.object({
  clientId: z.string(),
  name: z.string().nullable(),
  phone: z.string().nullable(),
  totalVisits: z.number(),
  lastBookingAt: nullableDate,
  marketingOptOut: z.boolean(),
  createdAt: date,
});
export type Customer = z.infer<typeof customerSchema>;
export const customerListSchema = z.object({ clients: z.array(customerSchema), ...paged });

export const mergeResultSchema = z.object({ moved: z.record(z.number()) });

export const IMAGE_KINDS = ['logo', 'cover', 'service', 'staff', 'gallery'] as const;
export const imageListSchema = z.object({
  images: z.array(
    z.object({
      imageId: z.string(),
      kind: z.enum(IMAGE_KINDS),
      targetName: z.string().nullable(),
      url: z.string().url(),
      bytes: z.number(),
      createdAt: date,
    }),
  ),
});

/** Writes that answer 204. */
export const noContent = z.null();
