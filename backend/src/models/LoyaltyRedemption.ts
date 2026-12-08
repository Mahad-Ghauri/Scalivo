import { Schema, model } from 'mongoose';

/**
 * A reward handed over at a visit — the only thing that takes points away.
 *
 * Written in the same transaction as `ClientProfile.loyaltyRedeemedPoints`,
 * whose conditional $inc is what refuses a second redemption the balance
 * cannot cover. Undo (within LOYALTY_UNDO_HOURS) stamps `undoneAt` rather than
 * deleting, so the history the owner sees stays honest.
 */
const loyaltyRedemptionSchema = new Schema(
  {
    businessId: { type: String, required: true },
    clientId: { type: String, required: true },
    rewardId: { type: String, required: true },
    rewardName: { type: String, required: true },
    points: { type: Number, required: true, min: 1 },
    bookingId: { type: String, default: null },
    redeemedBy: { type: String, required: true },
    redeemedAt: { type: Date, required: true },
    undoneAt: { type: Date, default: null },
    undoneBy: { type: String, default: null },
  },
  { timestamps: true },
);

loyaltyRedemptionSchema.index({ businessId: 1, clientId: 1, redeemedAt: -1 });

export const LoyaltyRedemption = model('LoyaltyRedemption', loyaltyRedemptionSchema);
