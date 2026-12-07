import { Schema, model } from 'mongoose';

export const PAYMENT_METHODS = ['bank_transfer', 'raast', 'jazzcash', 'easypaisa', 'cash'] as const;

/**
 * A subscription payment an admin confirmed arrived (billing is manual), or a
 * refund, recorded as a negative amount. Separate from the Postgres deposits
 * ledger, which is customers paying businesses.
 */
const schema = new Schema(
  {
    businessId: { type: String, required: true },
    /** PKR paisa. Negative for a refund. */
    amountMinor: { type: Number, required: true },
    method: { type: String, enum: PAYMENT_METHODS, required: true },
    /** The bank or wallet reference; unique, so one transfer is never recorded twice. */
    transactionId: { type: String, required: true, unique: true, trim: true },
    receivedAt: { type: Date, required: true },
    periodStart: { type: Date, required: true },
    periodEnd: { type: Date, required: true },
    note: { type: String, default: null },
    recordedBy: { type: String, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
schema.index({ businessId: 1, receivedAt: -1 });
schema.index({ receivedAt: -1 });

export const SubscriptionPayment = model('SubscriptionPayment', schema);
