import mongoose from 'mongoose';
import {
  LOYALTY_DEFAULT_POINTS_PER_100,
  LOYALTY_UNDO_HOURS,
  loyaltyBalance,
  loyaltyPoints,
  type ClientLoyalty,
  type LoyaltyRedeemError,
  type LoyaltyRedemption as LoyaltyRedemptionView,
  type LoyaltyReward as LoyaltyRewardView,
} from '@scalivo/shared';
import { Business } from '../models/Business.js';
import { ClientProfile } from '../models/ClientProfile.js';
import { LoyaltyRedemption } from '../models/LoyaltyRedemption.js';
import { LoyaltyReward } from '../models/LoyaltyReward.js';

/**
 * Loyalty rewards (3.5): balances, the reward list, redeeming and undoing.
 *
 * Earned points are derived (spend × rate), redeemed points are recorded, and
 * `balance = earned − redeemed`. Every function here is scoped by businessId
 * first; callers have already checked the tenant and, for writes, that the
 * caller is the owner.
 */

const UNDO_MS = LOYALTY_UNDO_HOURS * 60 * 60 * 1000;

export async function pointsPer100(businessId: string): Promise<number> {
  const business = await Business.findById(businessId).select('loyalty').lean();
  return business?.loyalty?.pointsPer100 ?? LOYALTY_DEFAULT_POINTS_PER_100;
}

type RewardDoc = {
  _id: unknown;
  name: string;
  pointsCost: number;
  description?: string | null | undefined;
  active?: boolean | null | undefined;
};

export const rewardView = (r: RewardDoc): LoyaltyRewardView => ({
  id: String(r._id),
  name: r.name,
  pointsCost: r.pointsCost,
  description: r.description ?? null,
  active: r.active ?? true,
});

/** All rewards, cheapest first; `activeOnly` for anything a customer sees. */
export async function listRewards(businessId: string, activeOnly = false): Promise<LoyaltyRewardView[]> {
  const docs = await LoyaltyReward.find({ businessId, ...(activeOnly ? { active: true } : {}) })
    .sort({ pointsCost: 1, _id: 1 })
    .lean();
  return docs.map(rewardView);
}

/** Earned, redeemed and spendable points for one customer of one business. */
export async function balanceFor(
  businessId: string,
  clientId: string,
): Promise<{ pointsPer100: number; earned: number; redeemed: number; balance: number } | null> {
  const [rate, profile] = await Promise.all([
    pointsPer100(businessId),
    ClientProfile.findOne({ businessId, clientId }).select('lifetimeSpendMinor loyaltyRedeemedPoints').lean(),
  ]);
  if (!profile) return null;
  const earned = loyaltyPoints(profile.lifetimeSpendMinor ?? 0, rate);
  const redeemed = profile.loyaltyRedeemedPoints ?? 0;
  return { pointsPer100: rate, earned, redeemed, balance: loyaltyBalance(earned, redeemed) };
}

type RedemptionDoc = {
  _id: unknown;
  rewardId: string;
  rewardName: string;
  points: number;
  bookingId?: string | null | undefined;
  redeemedAt: Date;
  undoneAt?: Date | null | undefined;
};

const redemptionView = (r: RedemptionDoc, now: Date): LoyaltyRedemptionView => ({
  id: String(r._id),
  rewardId: r.rewardId,
  rewardName: r.rewardName,
  points: r.points,
  bookingId: r.bookingId ?? null,
  redeemedAt: r.redeemedAt.toISOString(),
  undoneAt: r.undoneAt?.toISOString() ?? null,
  undoable: !r.undoneAt && now.getTime() - r.redeemedAt.getTime() < UNDO_MS,
});

/** What the client profile shows. Null when this business has no such customer. */
export async function clientLoyalty(
  businessId: string,
  clientId: string,
  now = new Date(),
): Promise<ClientLoyalty | null> {
  const balance = await balanceFor(businessId, clientId);
  if (!balance) return null;
  const [rewards, redemptions] = await Promise.all([
    listRewards(businessId, true),
    LoyaltyRedemption.find({ businessId, clientId }).sort({ redeemedAt: -1 }).limit(50).lean(),
  ]);
  return {
    ...balance,
    rewards: rewards.map((r) => ({ ...r, affordable: r.pointsCost <= balance.balance })),
    redemptions: redemptions.map((r) => redemptionView(r, now)),
  };
}

export type RedeemResult =
  | { ok: true; redemption: LoyaltyRedemptionView }
  | { ok: false; reason: LoyaltyRedeemError };

/**
 * Hand a reward over. The balance check IS the write: a conditional $inc on the
 * profile that only matches while `redeemed + cost ≤ earned`, in the same
 * transaction as the redemption row — so two taps on "Redeem" at once spend
 * the points once, never twice.
 */
export async function redeemReward(input: {
  businessId: string;
  clientId: string;
  rewardId: string;
  bookingId?: string | null | undefined;
  redeemedBy: string;
  now?: Date;
}): Promise<RedeemResult> {
  const { businessId, clientId, rewardId } = input;
  const now = input.now ?? new Date();
  if (!mongoose.isValidObjectId(rewardId)) return { ok: false, reason: 'not_found' };

  const [reward, balance] = await Promise.all([
    LoyaltyReward.findOne({ _id: rewardId, businessId }).lean(),
    balanceFor(businessId, clientId),
  ]);
  if (!reward || !balance) return { ok: false, reason: 'not_found' };
  if (!reward.active) return { ok: false, reason: 'reward_inactive' };
  if (balance.balance < reward.pointsCost) return { ok: false, reason: 'insufficient_points' };

  const session = await mongoose.startSession();
  let created: RedemptionDoc | null = null;
  try {
    await session.withTransaction(async () => {
      created = null;
      const moved = await ClientProfile.updateOne(
        {
          businessId,
          clientId,
          // Missing on profiles written before 3.5 — the same as zero.
          $or: [
            { loyaltyRedeemedPoints: { $lte: balance.earned - reward.pointsCost } },
            { loyaltyRedeemedPoints: { $exists: false } },
          ],
        },
        { $inc: { loyaltyRedeemedPoints: reward.pointsCost } },
        { session },
      );
      if (moved.modifiedCount !== 1) return;
      const [doc] = await LoyaltyRedemption.create(
        [
          {
            businessId,
            clientId,
            rewardId,
            rewardName: reward.name,
            points: reward.pointsCost,
            bookingId: input.bookingId ?? null,
            redeemedBy: input.redeemedBy,
            redeemedAt: now,
          },
        ],
        { session },
      );
      created = doc!.toObject();
    });
  } finally {
    await session.endSession();
  }
  const done = created as RedemptionDoc | null;
  if (!done) return { ok: false, reason: 'insufficient_points' };
  return { ok: true, redemption: redemptionView(done, now) };
}

export type UndoResult = { ok: true } | { ok: false; reason: 'not_found' | 'too_late' | 'already_undone' };

/** Give the points back, within LOYALTY_UNDO_HOURS of a mistaken tap. */
export async function undoRedemption(input: {
  businessId: string;
  clientId: string;
  redemptionId: string;
  undoneBy: string;
  now?: Date;
}): Promise<UndoResult> {
  const { businessId, clientId, redemptionId } = input;
  const now = input.now ?? new Date();
  if (!mongoose.isValidObjectId(redemptionId)) return { ok: false, reason: 'not_found' };

  const session = await mongoose.startSession();
  let result: UndoResult = { ok: false, reason: 'not_found' };
  try {
    await session.withTransaction(async () => {
      const doc = await LoyaltyRedemption.findOneAndUpdate(
        {
          _id: redemptionId,
          businessId,
          clientId,
          undoneAt: null,
          redeemedAt: { $gt: new Date(now.getTime() - UNDO_MS) },
        },
        { $set: { undoneAt: now, undoneBy: input.undoneBy } },
        { new: true, session },
      );
      if (!doc) {
        const existing = await LoyaltyRedemption.findOne({ _id: redemptionId, businessId, clientId })
          .session(session)
          .lean();
        result = !existing
          ? { ok: false, reason: 'not_found' }
          : existing.undoneAt
            ? { ok: false, reason: 'already_undone' }
            : { ok: false, reason: 'too_late' };
        return;
      }
      await ClientProfile.updateOne(
        { businessId, clientId },
        { $inc: { loyaltyRedeemedPoints: -doc.points } },
        { session },
      );
      result = { ok: true };
    });
  } finally {
    await session.endSession();
  }
  return result;
}

/** Times each reward has been redeemed (and not undone) by one customer — the claim cycle. */
export async function redemptionCounts(businessId: string, clientId: string): Promise<Map<string, number>> {
  const rows = await LoyaltyRedemption.aggregate<{ _id: string; n: number }>([
    { $match: { businessId, clientId, undoneAt: null } },
    { $group: { _id: '$rewardId', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [r._id, r.n]));
}
