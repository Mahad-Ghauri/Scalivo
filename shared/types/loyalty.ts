/**
 * Loyalty rewards — milestone 3.5.
 *
 * Points are EARNED by completed spend and derived, never stored (see
 * `loyaltyPoints` in me.ts). What is stored is what cannot be derived:
 *
 * - the rewards an owner offers ("500 points → Free facial");
 * - each REDEMPTION, the owner handing a reward over at a visit.
 *
 * So a customer's balance is `earned − redeemed`, and a redemption is the only
 * thing that ever takes points away.
 *
 * Only the business OWNER may configure rewards, change the rate or redeem —
 * a hard requirement, enforced on the server and hidden in the clients.
 */

/** Points per Rs 100 of completed spend when an owner has set nothing. */
export const LOYALTY_DEFAULT_POINTS_PER_100 = 1;
export const LOYALTY_MAX_POINTS_PER_100 = 100;
/** Enough for any real menu; a bound so one business cannot grow an unbounded list. */
export const LOYALTY_MAX_REWARDS = 20;
export const LOYALTY_MAX_REWARD_POINTS = 1_000_000;
export const LOYALTY_REWARD_NAME_MAX = 60;
export const LOYALTY_REWARD_DESCRIPTION_MAX = 200;
/** A redemption tapped by mistake can be undone for this long. */
export const LOYALTY_UNDO_HOURS = 24;

export interface LoyaltyReward {
  id: string;
  name: string;
  pointsCost: number;
  description: string | null;
  /** Inactive rewards are kept for the owner but offered to nobody. */
  active: boolean;
}

/** `GET /businesses/:businessId/loyalty` */
export interface LoyaltySettings {
  pointsPer100: number;
  rewards: LoyaltyReward[];
}

export interface LoyaltyRedemption {
  id: string;
  rewardId: string;
  /** As it was called when redeemed — the reward may since have been renamed or removed. */
  rewardName: string;
  points: number;
  bookingId: string | null;
  redeemedAt: string;
  undoneAt: string | null;
  /** Still inside the undo window and not already undone. */
  undoable: boolean;
}

/** `GET /businesses/:businessId/clients/:clientId/loyalty` */
export interface ClientLoyalty {
  pointsPer100: number;
  earned: number;
  redeemed: number;
  balance: number;
  /** Active rewards, cheapest first, each marked with whether the balance covers it. */
  rewards: (LoyaltyReward & { affordable: boolean })[];
  /** Most recent first, undone ones included so the history is honest. */
  redemptions: LoyaltyRedemption[];
}

/** Why a redemption was refused. */
export type LoyaltyRedeemError = 'insufficient_points' | 'reward_inactive' | 'not_found';
