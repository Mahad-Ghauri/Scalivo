import express, { type Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { PLAN } from '@scalivo/shared';
import { getAuth, requireAuth, requireTenant } from '../auth/middleware.js';
import { fieldErrors, param } from '../http/params.js';
import { logger } from '../lib/logger.js';
import { Business } from '../models/Business.js';
import { planSummary } from './plan.js';

const planChange = z
  .object({
    plan: z.enum([PLAN.GROWTH, PLAN.PRO]),
    /** ISO instant, or null to end any trial now. Omitted: the trial is left as it is. */
    trialEndsAt: z.string().datetime().nullable().optional(),
  })
  .strict();

/**
 * Mounted at the app root because it serves two prefixes:
 * - `GET /businesses/:businessId/plan`: the owner's plan, limits and usage.
 * - `PUT /admin/businesses/:businessId/plan`: how a plan changes while billing is
 *   manual. Admin role only; an owner cannot upgrade themselves for free.
 */
export function createBillingRouter(): Router {
  const router = express.Router();

  router.get('/businesses/:businessId/plan', requireAuth, requireTenant(), async (req, res) => {
    const summary = await planSummary(param(req, 'businessId'));
    if (!summary) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.json(summary);
  });

  router.put(
    '/admin/businesses/:businessId/plan',
    requireAuth,
    express.json({ limit: '2kb' }),
    async (req, res) => {
      const auth = getAuth(res);
      if (auth.role !== 'admin') {
        res.status(404).json({ error: 'not found' });
        return;
      }
      const businessId = param(req, 'businessId');
      if (!mongoose.isValidObjectId(businessId)) {
        res.status(404).json({ error: 'not found' });
        return;
      }
      const parsed = planChange.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'invalid plan', fields: fieldErrors(parsed.error) });
        return;
      }

      const set: Record<string, unknown> = { plan: parsed.data.plan, planUpdatedAt: new Date() };
      if (parsed.data.trialEndsAt !== undefined)
        set.trialEndsAt = parsed.data.trialEndsAt === null ? null : new Date(parsed.data.trialEndsAt);

      const updated = await Business.findByIdAndUpdate(businessId, { $set: set }, { new: true })
        .select('_id')
        .lean();
      if (!updated) {
        res.status(404).json({ error: 'not found' });
        return;
      }
      logger.info({ businessId, by: auth.userId, ...set }, 'plan changed');
      res.json(await planSummary(businessId));
    },
  );

  return router;
}
