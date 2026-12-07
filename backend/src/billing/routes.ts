import express, { type Router } from 'express';
import { requireAuth, requireTenant } from '../auth/middleware.js';
import { param } from '../http/params.js';
import { planSummary } from './plan.js';

/**
 * `GET /businesses/:businessId/plan`: the owner's plan, limits and usage.
 * Plans change through the admin API (admin/routes.ts) or `npm run set-plan`.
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

  return router;
}
