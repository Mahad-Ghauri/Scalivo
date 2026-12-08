import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import {
  LOYALTY_MAX_POINTS_PER_100,
  LOYALTY_MAX_REWARD_POINTS,
  LOYALTY_MAX_REWARDS,
  LOYALTY_REWARD_DESCRIPTION_MAX,
  LOYALTY_REWARD_NAME_MAX,
  type LoyaltySettings,
} from '@scalivo/shared';
import { getAuth, requireAuth, requireTenant } from '../auth/middleware.js';
import { fieldErrors, param } from '../http/params.js';
import { Booking } from '../models/Booking.js';
import { Business } from '../models/Business.js';
import { LoyaltyReward } from '../models/LoyaltyReward.js';
import { clientLoyalty, listRewards, pointsPer100, redeemReward, rewardView, undoRedemption } from './service.js';

/**
 * Loyalty rewards over HTTP (3.5).
 *
 * Reading is for anyone who can reach the business. Changing anything — the
 * rate, the rewards, redeeming, undoing — is for the business OWNER only. That
 * is an explicit product rule, so it is an explicit check: requireTenant
 * happens to refuse staff today, but it lets admins through, and it would stop
 * protecting this the day a staff API is opened up.
 */

/** 403 for anybody past the tenant check who is not an owner of this business. */
function requireOwner(req: Request, res: Response, next: NextFunction): void {
  const auth = getAuth(res);
  if (auth.role !== 'owner' || !auth.businessIds.includes(param(req, 'businessId'))) {
    res.status(403).json({ error: 'Only the business owner can change loyalty rewards.' });
    return;
  }
  next();
}

const settingsBody = z.object({
  pointsPer100: z.number().int().min(1).max(LOYALTY_MAX_POINTS_PER_100),
});

const description = z
  .string()
  .trim()
  .max(LOYALTY_REWARD_DESCRIPTION_MAX)
  .nullable()
  .transform((v) => (v ? v : null));

const rewardBody = z.object({
  name: z.string().trim().min(1).max(LOYALTY_REWARD_NAME_MAX),
  pointsCost: z.number().int().min(1).max(LOYALTY_MAX_REWARD_POINTS),
  description: description.optional(),
  active: z.boolean().optional(),
});

const rewardPatch = rewardBody.partial().refine((v) => Object.keys(v).length > 0, 'nothing to change');

const redeemBody = z.object({
  rewardId: z.string().min(1).max(64),
  bookingId: z.string().max(64).nullable().optional(),
});

export function createLoyaltyRouter(): Router {
  const router = express.Router();
  const json = express.json();
  const read = [requireAuth, requireTenant()] as const;
  const write = [requireAuth, requireTenant(), requireOwner] as const;

  const settings = async (businessId: string): Promise<LoyaltySettings> => ({
    pointsPer100: await pointsPer100(businessId),
    rewards: await listRewards(businessId),
  });

  router.get('/:businessId/loyalty', ...read, async (req, res) => {
    res.json(await settings(param(req, 'businessId')));
  });

  router.patch('/:businessId/loyalty', ...write, json, async (req, res) => {
    const parsed = settingsBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Points per Rs 100 must be a whole number from 1 to 100.', fields: fieldErrors(parsed.error) });
      return;
    }
    const businessId = param(req, 'businessId');
    const updated = await Business.updateOne(
      { _id: businessId },
      { $set: { 'loyalty.pointsPer100': parsed.data.pointsPer100 } },
    );
    if (updated.matchedCount === 0) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.json(await settings(businessId));
  });

  router.post('/:businessId/loyalty/rewards', ...write, json, async (req, res) => {
    const parsed = rewardBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Check the reward details.', fields: fieldErrors(parsed.error) });
      return;
    }
    const businessId = param(req, 'businessId');
    if ((await LoyaltyReward.countDocuments({ businessId })) >= LOYALTY_MAX_REWARDS) {
      res.status(409).json({ error: `A business can have up to ${LOYALTY_MAX_REWARDS} rewards.` });
      return;
    }
    const reward = await LoyaltyReward.create({
      businessId,
      name: parsed.data.name,
      pointsCost: parsed.data.pointsCost,
      description: parsed.data.description ?? null,
      active: parsed.data.active ?? true,
    });
    res.status(201).json(rewardView(reward));
  });

  router.patch('/:businessId/loyalty/rewards/:rewardId', ...write, json, async (req, res) => {
    const parsed = rewardPatch.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Check the reward details.', fields: fieldErrors(parsed.error) });
      return;
    }
    const rewardId = param(req, 'rewardId');
    if (!mongoose.isValidObjectId(rewardId)) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    const set = Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined));
    const reward = await LoyaltyReward.findOneAndUpdate(
      { _id: rewardId, businessId: param(req, 'businessId') },
      { $set: set },
      { new: true, runValidators: true },
    );
    if (!reward) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.json(rewardView(reward));
  });

  router.delete('/:businessId/loyalty/rewards/:rewardId', ...write, async (req, res) => {
    const rewardId = param(req, 'rewardId');
    const deleted = mongoose.isValidObjectId(rewardId)
      ? await LoyaltyReward.deleteOne({ _id: rewardId, businessId: param(req, 'businessId') })
      : { deletedCount: 0 };
    if (deleted.deletedCount === 0) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.status(204).end();
  });

  router.get('/:businessId/clients/:clientId/loyalty', ...read, async (req, res) => {
    const clientId = param(req, 'clientId');
    const view = mongoose.isValidObjectId(clientId)
      ? await clientLoyalty(param(req, 'businessId'), clientId)
      : null;
    if (!view) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.json(view);
  });

  router.post('/:businessId/clients/:clientId/loyalty/redemptions', ...write, json, async (req, res) => {
    const parsed = redeemBody.safeParse(req.body);
    const businessId = param(req, 'businessId');
    const clientId = param(req, 'clientId');
    if (!parsed.success) {
      res.status(400).json({ error: 'Choose a reward to redeem.' });
      return;
    }
    if (!mongoose.isValidObjectId(clientId)) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    // A visit it was redeemed at must be this customer's, at this business.
    const bookingId = parsed.data.bookingId ?? null;
    if (
      bookingId &&
      (!mongoose.isValidObjectId(bookingId) || !(await Booking.exists({ _id: bookingId, businessId, clientId })))
    ) {
      res.status(400).json({ error: 'That appointment is not this customer’s.' });
      return;
    }

    const result = await redeemReward({
      businessId,
      clientId,
      rewardId: parsed.data.rewardId,
      bookingId,
      redeemedBy: getAuth(res).userId,
    });
    if (!result.ok) {
      const [status, error] = {
        not_found: [404, 'not found'],
        reward_inactive: [409, 'That reward is switched off.'],
        insufficient_points: [409, 'Not enough points for that reward.'],
      }[result.reason] as [number, string];
      res.status(status).json({ error, reason: result.reason });
      return;
    }
    res.status(201).json({ redemption: result.redemption, loyalty: await clientLoyalty(businessId, clientId) });
  });

  router.delete(
    '/:businessId/clients/:clientId/loyalty/redemptions/:redemptionId',
    ...write,
    async (req, res) => {
      const businessId = param(req, 'businessId');
      const clientId = param(req, 'clientId');
      const result = await undoRedemption({
        businessId,
        clientId,
        redemptionId: param(req, 'redemptionId'),
        undoneBy: getAuth(res).userId,
      });
      if (!result.ok) {
        const [status, error] = {
          not_found: [404, 'not found'],
          too_late: [409, 'A redemption can only be undone within 24 hours.'],
          already_undone: [409, 'That redemption was already undone.'],
        }[result.reason] as [number, string];
        res.status(status).json({ error, reason: result.reason });
        return;
      }
      res.json({ loyalty: await clientLoyalty(businessId, clientId) });
    },
  );

  return router;
}
