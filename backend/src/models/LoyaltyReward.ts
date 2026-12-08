import { Schema, model } from 'mongoose';
import { LOYALTY_REWARD_DESCRIPTION_MAX, LOYALTY_REWARD_NAME_MAX } from '@scalivo/shared';

/**
 * Something a business gives back for points — "500 points → Free facial" (3.5).
 *
 * Configured by the OWNER only (loyalty/routes.ts). Removing one is a real
 * delete: redemptions keep the name they were redeemed under, so history does
 * not depend on the reward surviving.
 */
const loyaltyRewardSchema = new Schema(
  {
    businessId: { type: String, required: true },
    name: { type: String, required: true, trim: true, maxlength: LOYALTY_REWARD_NAME_MAX },
    pointsCost: { type: Number, required: true, min: 1 },
    description: { type: String, default: null, maxlength: LOYALTY_REWARD_DESCRIPTION_MAX },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

loyaltyRewardSchema.index({ businessId: 1, pointsCost: 1 });

export const LoyaltyReward = model('LoyaltyReward', loyaltyRewardSchema);
