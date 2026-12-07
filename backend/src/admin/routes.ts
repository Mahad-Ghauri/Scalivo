import express, { type Router } from 'express';
import { z } from 'zod';
import { PLAN, SESSION_STATUS } from '@scalivo/shared';
import { getAuth, requireAuth } from '../auth/middleware.js';
import { planSummary } from '../billing/plan.js';
import { renewalAmountMinor } from '../billing/renewals.js';
import { param } from '../http/params.js';
import { AdminAction } from '../models/AdminAction.js';
import { Business } from '../models/Business.js';
import { Review } from '../models/Review.js';
import { PAYMENT_METHODS, SubscriptionPayment } from '../models/SubscriptionPayment.js';
import { User } from '../models/User.js';
import { listingChanged, paymentRecorded, planChanged, reviewHidden } from '../push/account-events.js';
import { pushToOwners } from '../push/fcm.js';
import { mountClientRoutes } from './clients.js';
import { mountImageRoutes } from './images.js';
import { mountOwnerRoutes, ownerRows } from './owners.js';
import { mountReviewRoutes } from './review.js';
import { DAY_MS, PAGE_SIZE, objectId, page, parse, reason, reasonOnly, record, requireAdmin, requireObjectId } from './support.js';

/**
 * The admin API (admin/ADMIN_RESPONSIBILITIES.md §8), mounted at `/admin`.
 *
 * Every route is admin-only and answers anyone else with 404, so the surface
 * is not even discoverable. Every write records an AdminAction with a reason.
 */

const businessQuery = z.object({
  page,
  q: z.string().trim().max(100).optional(),
  filter: z
    .enum(['all', 'whatsapp_down', 'trial_ending', 'overdue', 'unpublished', 'renewal_due', 'in_grace'])
    .default('all'),
});

const planChange = z
  .object({
    plan: z.enum([PLAN.GROWTH, PLAN.PRO]),
    /** ISO instant, or null to end any trial now. Omitted: the trial is left as it is. */
    trialEndsAt: z.string().datetime().nullable().optional(),
    reason,
  })
  .strict();

const paymentInput = z
  .object({
    /** PKR paisa; negative for a refund. */
    amountMinor: z.number().int().refine((n) => n !== 0, 'Amount cannot be zero').refine((n) => Math.abs(n) <= 100_000_000, 'Amount is too large'),
    method: z.enum(PAYMENT_METHODS),
    transactionId: z.string().trim().min(3).max(100),
    receivedAt: z.string().datetime(),
    periodStart: z.string().datetime(),
    periodEnd: z.string().datetime(),
    note: z.string().trim().max(500).optional(),
  })
  .strict()
  .refine((p) => new Date(p.periodEnd) > new Date(p.periodStart), {
    message: 'The period must end after it starts',
    path: ['periodEnd'],
  })
  .refine((p) => new Date(p.receivedAt).getTime() <= Date.now() + DAY_MS, {
    message: 'Record a payment once it has arrived, not before',
    path: ['receivedAt'],
  });

const listingChange = z.object({ removed: z.boolean(), reason }).strict();

const reviewQuery = z.object({ page, filter: z.enum(['low', 'all', 'hidden']).default('low') });
const actionQuery = z.object({ page, businessId: z.string().optional() });

function businessFilter(filter: z.infer<typeof businessQuery>['filter'], now: Date): Record<string, unknown> {
  switch (filter) {
    case 'whatsapp_down':
      return { 'whatsapp.status': { $ne: SESSION_STATUS.READY } };
    case 'trial_ending':
      return { trialEndsAt: { $gte: now, $lte: new Date(now.getTime() + 7 * DAY_MS) } };
    case 'overdue':
      // Paid before, and that period is over. Never-paid businesses are trials or pilots.
      return { paidUntil: { $ne: null, $lt: now } };
    case 'unpublished':
      return { published: false };
    // The windows billing/renewals.ts reminds in.
    case 'renewal_due':
      return { paidUntil: { $gt: now, $lte: new Date(now.getTime() + 5 * DAY_MS) } };
    case 'in_grace':
      return { paidUntil: { $gte: new Date(now.getTime() - 7 * DAY_MS), $lte: now } };
    default:
      return {};
  }
}

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Owner email and name per business id, in one query. */
async function ownersOf(businessIds: string[]) {
  const owners = await User.find({ role: 'owner', businessIds: { $in: businessIds } })
    .select('email name businessIds')
    .lean();
  const byBusiness = new Map<string, { email: string; name: string | null }>();
  for (const owner of owners) {
    for (const id of owner.businessIds) {
      if (!byBusiness.has(id)) byBusiness.set(id, { email: owner.email, name: owner.name ?? null });
    }
  }
  return byBusiness;
}

const BUSINESS_LIST_FIELDS =
  'name slug category city plan trialEndsAt paidUntil renewalReminders published listingRemoved whatsapp.status whatsapp.phone whatsapp.lastStatusChange createdAt';

type BusinessDoc = {
  _id: unknown;
  name: string;
  slug: string;
  category: string;
  city?: string | null;
  plan?: string | null;
  trialEndsAt?: Date | null;
  paidUntil?: Date | null;
  renewalReminders?: { due?: Date | null; grace?: Date | null } | null;
  published?: boolean;
  listingRemoved?: { at: Date; reason: string } | null;
  whatsapp?: { status?: string; phone?: string | null; lastStatusChange?: Date } | null;
  createdAt?: Date;
};

function businessRow(b: BusinessDoc, owner: { email: string; name: string | null } | undefined) {
  return {
    id: String(b._id),
    name: b.name,
    slug: b.slug,
    category: b.category,
    city: b.city ?? null,
    plan: b.plan ?? null,
    trialEndsAt: b.trialEndsAt ?? null,
    paidUntil: b.paidUntil ?? null,
    renewalReminders: { due: b.renewalReminders?.due ?? null, grace: b.renewalReminders?.grace ?? null },
    published: b.published ?? false,
    listingRemoved: b.listingRemoved ?? null,
    whatsappStatus: b.whatsapp?.status ?? SESSION_STATUS.CREATED,
    whatsappSince: b.whatsapp?.lastStatusChange ?? null,
    /** The business's WhatsApp number, for the admin's renewal message. */
    whatsappPhone: b.whatsapp?.phone ?? null,
    owner: owner ?? null,
    createdAt: b.createdAt ?? null,
  };
}

export function createAdminRouter(): Router {
  const router = express.Router();
  router.use(requireAuth, requireAdmin, express.json({ limit: '4kb' }));

  /** Counts for the overview: what needs attention today. */
  router.get('/overview', async (_req, res) => {
    const now = new Date();
    const [businesses, whatsappDown, trialsEnding, overdue, lowReviews, renewalsDue, inGrace] = await Promise.all([
      Business.countDocuments(),
      Business.countDocuments(businessFilter('whatsapp_down', now)),
      Business.countDocuments(businessFilter('trial_ending', now)),
      Business.countDocuments(businessFilter('overdue', now)),
      Review.countDocuments({ rating: { $lt: 4 }, hiddenByAdmin: null, createdAt: { $gte: new Date(now.getTime() - 7 * DAY_MS) } }),
      Business.countDocuments(businessFilter('renewal_due', now)),
      Business.countDocuments(businessFilter('in_grace', now)),
    ]);
    res.json({ businesses, whatsappDown, trialsEnding, overdue, lowReviewsThisWeek: lowReviews, renewalsDue, inGrace });
  });

  router.get('/businesses', async (req, res) => {
    const query = parse(businessQuery, req.query, res);
    if (!query) return;
    const where: Record<string, unknown> = businessFilter(query.filter, new Date());
    if (query.q) {
      const pattern = new RegExp(escapeRegex(query.q), 'i');
      where.$or = [{ name: pattern }, { slug: pattern }, { city: pattern }];
    }
    const [rows, total] = await Promise.all([
      Business.find(where)
        .select(BUSINESS_LIST_FIELDS)
        .sort({ createdAt: -1, _id: -1 })
        .skip((query.page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .lean<BusinessDoc[]>(),
      Business.countDocuments(where),
    ]);
    const owners = await ownersOf(rows.map((b) => String(b._id)));
    res.json({
      businesses: rows.map((b) => businessRow(b, owners.get(String(b._id)))),
      page: query.page,
      pageSize: PAGE_SIZE,
      total,
    });
  });

  router.get('/businesses/:businessId', requireObjectId('businessId'), async (req, res) => {
    const businessId = param(req, 'businessId');
    const business = await Business.findById(businessId).select(BUSINESS_LIST_FIELDS).lean<BusinessDoc>();
    if (!business) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    const [owners, plan, payments, actions] = await Promise.all([
      ownerRows(businessId),
      planSummary(businessId),
      SubscriptionPayment.find({ businessId }).sort({ receivedAt: -1 }).limit(50).lean(),
      AdminAction.find({ businessId }).sort({ createdAt: -1 }).limit(50).lean(),
    ]);
    const first = owners[0];
    res.json({
      business: businessRow(business, first && { email: first.email, name: first.name }),
      owners,
      renewal: business.paidUntil ? { amountMinor: await renewalAmountMinor(businessId, business.plan) } : null,
      plan,
      payments: payments.map(paymentRow),
      actions: actions.map(actionRow),
    });
  });

  router.put('/businesses/:businessId/plan', requireObjectId('businessId'), async (req, res) => {
    const input = parse(planChange, req.body, res);
    if (!input) return;
    const businessId = param(req, 'businessId');
    const before = await Business.findById(businessId).select('plan trialEndsAt timezone').lean();
    if (!before) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    const set: Record<string, unknown> = { plan: input.plan, planUpdatedAt: new Date() };
    if (input.trialEndsAt !== undefined) set.trialEndsAt = input.trialEndsAt === null ? null : new Date(input.trialEndsAt);
    await Business.updateOne({ _id: businessId }, { $set: set });
    await record(res, {
      action: 'plan.change',
      businessId,
      reason: input.reason,
      detail: {
        plan: { from: before.plan ?? null, to: input.plan },
        ...(input.trialEndsAt !== undefined && { trialEndsAt: { from: before.trialEndsAt ?? null, to: set.trialEndsAt } }),
      },
    });
    await pushToOwners(
      businessId,
      planChanged({
        from: before.plan ?? null,
        to: input.plan,
        trialEndsAt: set.trialEndsAt as Date | null | undefined,
        timezone: before.timezone ?? 'Asia/Karachi',
      }),
    );
    res.json(await planSummary(businessId));
  });

  router.post('/businesses/:businessId/payments', requireObjectId('businessId'), async (req, res) => {
    const input = parse(paymentInput, req.body, res);
    if (!input) return;
    const businessId = param(req, 'businessId');
    if (!(await Business.exists({ _id: businessId }))) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    let payment;
    try {
      payment = await SubscriptionPayment.create({
        ...input,
        businessId,
        note: input.note ?? null,
        receivedAt: new Date(input.receivedAt),
        periodStart: new Date(input.periodStart),
        periodEnd: new Date(input.periodEnd),
        recordedBy: getAuth(res).userId,
      });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        res.status(409).json({ error: 'already recorded', fields: { transactionId: 'This transaction is already recorded' } });
        return;
      }
      throw err;
    }
    // A payment moves "paid until" forward; a refund never moves it.
    if (input.amountMinor > 0) {
      await Business.updateOne(
        { _id: businessId, $or: [{ paidUntil: null }, { paidUntil: { $lt: payment.periodEnd } }] },
        { $set: { paidUntil: payment.periodEnd } },
      );
    }
    await record(res, {
      action: input.amountMinor > 0 ? 'payment.record' : 'payment.refund',
      businessId,
      targetId: String(payment._id),
      reason: input.note ?? `${input.method} ${input.transactionId}`,
      detail: { amountMinor: input.amountMinor, transactionId: input.transactionId },
    });
    const after = await Business.findById(businessId).select('paidUntil timezone').lean();
    await pushToOwners(
      businessId,
      paymentRecorded({ amountMinor: input.amountMinor, paidUntil: after?.paidUntil ?? null, timezone: after?.timezone ?? 'Asia/Karachi' }),
    );
    res.status(201).json(paymentRow(payment.toObject()));
  });

  router.get('/payments', async (req, res) => {
    const query = parse(z.object({ page }), req.query, res);
    if (!query) return;
    const [rows, total] = await Promise.all([
      SubscriptionPayment.find().sort({ receivedAt: -1, _id: -1 }).skip((query.page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
      SubscriptionPayment.countDocuments(),
    ]);
    const names = await businessNames(rows.map((p) => p.businessId));
    res.json({
      payments: rows.map((p) => ({ ...paymentRow(p), businessName: names.get(p.businessId) ?? null })),
      page: query.page,
      pageSize: PAGE_SIZE,
      total,
    });
  });

  router.put('/businesses/:businessId/listing', requireObjectId('businessId'), async (req, res) => {
    const input = parse(listingChange, req.body, res);
    if (!input) return;
    const businessId = param(req, 'businessId');
    // Restoring clears the block only; the owner republishes when they are ready.
    const update = input.removed
      ? { $set: { published: false, listingRemoved: { at: new Date(), reason: input.reason } } }
      : { $set: { listingRemoved: null } };
    const result = await Business.updateOne({ _id: businessId }, update);
    if (result.matchedCount === 0) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    await record(res, { action: input.removed ? 'listing.remove' : 'listing.restore', businessId, reason: input.reason });
    await pushToOwners(businessId, listingChanged({ removed: input.removed, reason: input.reason }));
    res.status(204).end();
  });

  router.get('/reviews', async (req, res) => {
    const query = parse(reviewQuery, req.query, res);
    if (!query) return;
    const where =
      query.filter === 'hidden'
        ? { hiddenByAdmin: { $ne: null } }
        : query.filter === 'low'
          ? { rating: { $lt: 4 }, hiddenByAdmin: null }
          : {};
    const [rows, total] = await Promise.all([
      Review.find(where).sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
      Review.countDocuments(where),
    ]);
    const names = await businessNames(rows.map((r) => r.businessId));
    res.json({
      reviews: rows.map((r) => ({
        id: String(r._id),
        businessId: r.businessId,
        businessName: names.get(r.businessId) ?? null,
        authorName: r.authorName,
        rating: r.rating,
        comment: r.comment ?? '',
        serviceName: r.serviceName ?? null,
        published: r.published,
        hiddenByAdmin: r.hiddenByAdmin ?? null,
        createdAt: r.createdAt,
      })),
      page: query.page,
      pageSize: PAGE_SIZE,
      total,
    });
  });

  router.post('/reviews/:reviewId/hide', requireObjectId('reviewId'), async (req, res) => {
    const input = parse(reasonOnly, req.body, res);
    if (!input) return;
    const reviewId = param(req, 'reviewId');
    const review = await Review.findOneAndUpdate(
      { _id: reviewId },
      { $set: { published: false, hiddenByAdmin: { at: new Date(), reason: input.reason } } },
    ).lean();
    if (!review) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    await record(res, { action: 'review.hide', businessId: review.businessId, targetId: reviewId, reason: input.reason });
    await pushToOwners(review.businessId, reviewHidden({ authorName: review.authorName, reason: input.reason }));
    res.status(204).end();
  });

  router.get('/actions', async (req, res) => {
    const query = parse(actionQuery, req.query, res);
    if (!query) return;
    const where = query.businessId ? { businessId: query.businessId } : {};
    const [rows, total] = await Promise.all([
      AdminAction.find(where).sort({ createdAt: -1, _id: -1 }).skip((query.page - 1) * PAGE_SIZE).limit(PAGE_SIZE).lean(),
      AdminAction.countDocuments(where),
    ]);
    const [names, admins] = await Promise.all([
      businessNames(rows.flatMap((a) => (a.businessId ? [a.businessId] : []))),
      User.find({ _id: { $in: [...new Set(rows.map((a) => a.adminId))].filter(objectId) } }).select('email').lean(),
    ]);
    const emails = new Map(admins.map((a) => [String(a._id), a.email]));
    res.json({
      actions: rows.map((a) => ({
        ...actionRow(a),
        businessName: a.businessId ? (names.get(a.businessId) ?? null) : null,
        adminEmail: emails.get(a.adminId) ?? null,
      })),
      page: query.page,
      pageSize: PAGE_SIZE,
      total,
    });
  });

  mountOwnerRoutes(router);
  mountClientRoutes(router);
  mountImageRoutes(router);
  mountReviewRoutes(router);

  return router;
}

async function businessNames(ids: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)].filter(objectId);
  if (unique.length === 0) return new Map();
  const rows = await Business.find({ _id: { $in: unique } }).select('name').lean();
  return new Map(rows.map((b) => [String(b._id), b.name]));
}

type PaymentDoc = {
  _id: unknown;
  businessId: string;
  amountMinor: number;
  method: string;
  transactionId: string;
  receivedAt: Date;
  periodStart: Date;
  periodEnd: Date;
  note?: string | null;
  recordedBy: string;
  createdAt?: Date;
};

function paymentRow(p: PaymentDoc) {
  return {
    id: String(p._id),
    businessId: p.businessId,
    amountMinor: p.amountMinor,
    method: p.method,
    transactionId: p.transactionId,
    receivedAt: p.receivedAt,
    periodStart: p.periodStart,
    periodEnd: p.periodEnd,
    note: p.note ?? null,
    recordedBy: p.recordedBy,
    createdAt: p.createdAt ?? null,
  };
}

type ActionDoc = {
  _id: unknown;
  adminId: string;
  action: string;
  businessId?: string | null;
  targetId?: string | null;
  reason: string;
  detail?: unknown;
  createdAt?: Date;
};

function actionRow(a: ActionDoc) {
  return {
    id: String(a._id),
    adminId: a.adminId,
    action: a.action,
    businessId: a.businessId ?? null,
    targetId: a.targetId ?? null,
    reason: a.reason,
    detail: a.detail ?? null,
    createdAt: a.createdAt ?? null,
  };
}
