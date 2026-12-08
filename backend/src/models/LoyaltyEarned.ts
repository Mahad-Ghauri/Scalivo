import { Schema, model } from 'mongoose';

/**
 * The claim behind "You've earned a Free facial" (loyalty/earned.ts).
 *
 * One row per (customer, reward, cycle), unique, inserted BEFORE anyone is told
 * — so overlapping passes, a restart and a retry all collide here instead of
 * messaging the customer twice. `cycle` is how many times they have already
 * redeemed that reward: redeeming it opens the next cycle, so earning it again
 * is news again, and undoing a redemption returns to a cycle already claimed.
 */
const loyaltyEarnedSchema = new Schema(
  {
    businessId: { type: String, required: true },
    clientId: { type: String, required: true },
    rewardId: { type: String, required: true },
    cycle: { type: Number, required: true },
    at: { type: Date, required: true },
    /** What happened to the WhatsApp half: sent, or why not. */
    message: { type: String, enum: ['sent', 'opted_out', 'not_sent'], default: 'not_sent' },
  },
  { timestamps: false },
);

loyaltyEarnedSchema.index({ businessId: 1, clientId: 1, rewardId: 1, cycle: 1 }, { unique: true });

export const LoyaltyEarned = model('LoyaltyEarned', loyaltyEarnedSchema);
