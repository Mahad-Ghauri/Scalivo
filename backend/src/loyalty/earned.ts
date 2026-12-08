import type { HydratedDocument, InferSchemaType } from 'mongoose';
import { BOOKING_STATUS, NOTIFICATION_KIND, type LoyaltyReward as LoyaltyRewardView } from '@scalivo/shared';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';
import { isDuplicateKey } from '../lib/mongo.js';
import { Booking } from '../models/Booking.js';
import { Business } from '../models/Business.js';
import { Client } from '../models/Client.js';
import { LoyaltyEarned } from '../models/LoyaltyEarned.js';
import { LoyaltyReward } from '../models/LoyaltyReward.js';
import { meTokenFor } from '../me/token.js';
import { sendTracked, type SendDeps } from '../notifications/send.js';
import { PUSH_CHANNEL, pushToOwners, type PushMessage } from '../push/fcm.js';
import { isWakingHour } from '../push/quiet-hours.js';
import { optedOut } from '../retention/eligibility.js';
import * as copy from '../whatsapp/messages.js';
import { balanceFor, listRewards, redemptionCounts } from './service.js';

/**
 * "You've earned a Free facial" — told once, when a reward becomes affordable.
 *
 * A pass rather than a call inside the "Complete" tap, for the reason the
 * review request is one: a send fired from a request handler is lost whenever
 * the process restarts, and the owner's tap must not wait on WhatsApp.
 *
 * Only customers with a visit completed in the last LOOKBACK are checked. That
 * bound is what stops a newly created reward — or the first run of this
 * feature — messaging every customer who already had the points: they hear at
 * their next visit instead, one at a time.
 *
 * Exactly once: each (customer, reward, cycle) is claimed in LoyaltyEarned
 * before anyone is told. The cycle is how often they have redeemed that reward,
 * so earning it again after redeeming is news again.
 *
 * WhatsApp honours STOP (checked here, as follow-ups do) but is not marketing:
 * no quiet period, no daily allowance. The owner's push goes regardless — the
 * owner wants to know at the counter. Both wait for waking hours in the
 * business's timezone; the lookback is long enough to still be inside it.
 */

const INTERVAL_MS = 5 * 60 * 1000;
const LOOKBACK_MS = 48 * 60 * 60 * 1000;

type BusinessDoc = HydratedDocument<InferSchemaType<typeof Business.schema>>;

export function loyaltyEarnedPush(facts: {
  clientId: string;
  clientName: string | null;
  rewards: string[];
  balance: number;
}): PushMessage {
  const who = facts.clientName?.trim() || 'A customer';
  const what = facts.rewards.length === 1 ? facts.rewards[0]! : `${facts.rewards.length} rewards`;
  return {
    title: `${who} earned ${what}`,
    body: `${facts.balance.toLocaleString('en-PK')} points. Redeem it from their profile at the next visit.`,
    channel: PUSH_CHANNEL.BOOKINGS,
    route: '/client',
    kind: 'loyalty.earned',
    clientId: facts.clientId,
  };
}

/** One customer: claim whatever became affordable, then tell them and the owner once. */
export async function checkClientRewards(
  deps: SendDeps,
  business: { _id: unknown; name: string },
  rewards: LoyaltyRewardView[],
  clientId: string,
  now: Date,
): Promise<LoyaltyRewardView[]> {
  const businessId = String(business._id);
  const balance = await balanceFor(businessId, clientId);
  if (!balance) return [];
  const affordable = rewards.filter((r) => r.active && r.pointsCost <= balance.balance);
  if (affordable.length === 0) return [];

  const cycles = await redemptionCounts(businessId, clientId);
  const claimed: { reward: LoyaltyRewardView; claimId: string }[] = [];
  for (const reward of affordable) {
    try {
      const claim = await LoyaltyEarned.create({
        businessId,
        clientId,
        rewardId: reward.id,
        cycle: cycles.get(reward.id) ?? 0,
        at: now,
      });
      claimed.push({ reward, claimId: String(claim._id) });
    } catch (err) {
      if (!isDuplicateKey(err)) throw err;
    }
  }
  if (claimed.length === 0) return [];

  // Most valuable first: the message leads with the best thing they can have.
  claimed.sort((a, b) => b.reward.pointsCost - a.reward.pointsCost);
  const names = claimed.map((c) => c.reward.name);
  const claimIds = claimed.map((c) => c.claimId);
  const client = await Client.findById(clientId).select('displayName').lean();

  await pushToOwners(
    businessId,
    loyaltyEarnedPush({ clientId, clientName: client?.displayName ?? null, rewards: names, balance: balance.balance }),
  );

  if (await optedOut(businessId, clientId)) {
    await LoyaltyEarned.updateMany({ _id: { $in: claimIds } }, { $set: { message: 'opted_out' } });
    return claimed.map((c) => c.reward);
  }

  let meUrl: string | null = null;
  try {
    const token = await meTokenFor(businessId, clientId);
    meUrl = token ? `${env.WEB_URL}/me/${token}` : null;
  } catch (err) {
    logger.warn({ err, businessId }, 'could not address the customer page');
  }

  const sent = await sendTracked(deps, {
    businessId,
    clientId,
    kind: NOTIFICATION_KIND.LOYALTY_REWARD,
    dedupeKey: `loyalty:${claimIds[0]}`,
    text: copy.loyaltyRewardEarned({
      businessName: business.name,
      firstName: client?.displayName?.trim().split(/\s+/)[0] || null,
      rewards: names,
      balance: balance.balance,
      meUrl,
    }),
    scheduledFor: now,
  });
  if (sent.ok) await LoyaltyEarned.updateMany({ _id: { $in: claimIds } }, { $set: { message: 'sent' } });
  logger.info({ businessId, clientId, rewards: claimIds.length, sent: sent.ok }, 'loyalty reward earned');
  return claimed.map((c) => c.reward);
}

/** One business's pass. Exported so tests drive a single tenant. */
export async function loyaltyPassFor(deps: SendDeps, business: BusinessDoc, now = new Date()): Promise<void> {
  if (!isWakingHour(business.timezone, now)) return;
  const businessId = String(business._id);
  const rewards = await listRewards(businessId, true);
  if (rewards.length === 0) return;

  const clientIds = await Booking.distinct('clientId', {
    businessId,
    status: BOOKING_STATUS.COMPLETED,
    completedAt: { $gte: new Date(now.getTime() - LOOKBACK_MS), $lte: now },
  });
  for (const clientId of clientIds) {
    try {
      await checkClientRewards(deps, business, rewards, String(clientId), now);
    } catch (err) {
      logger.error({ err, businessId, clientId }, 'loyalty check failed');
    }
  }
}

export async function loyaltyPassOnce(deps: SendDeps, now = new Date()): Promise<void> {
  const businessIds = await LoyaltyReward.distinct('businessId', { active: true });
  const businesses = await Business.find({ _id: { $in: businessIds } });
  for (const business of businesses) {
    try {
      await loyaltyPassFor(deps, business, now);
    } catch (err) {
      logger.error({ err, businessId: String(business._id) }, 'loyalty pass failed');
    }
  }
}

export function startLoyaltyJob(deps: SendDeps): () => void {
  const timer = setInterval(() => {
    loyaltyPassOnce(deps).catch((err) => logger.error({ err }, 'loyalty tick failed'));
  }, INTERVAL_MS);
  timer.unref();
  return () => clearInterval(timer);
}
