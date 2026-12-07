import { Schema, model } from 'mongoose';

/**
 * One thing a Scalivo admin did: the platform's own audit trail, separate from
 * the owners' ActivityLog because admins act across every business.
 * Append-only: nothing in the code updates or deletes a row.
 */
const schema = new Schema(
  {
    adminId: { type: String, required: true },
    action: { type: String, required: true },
    businessId: { type: String, default: null },
    targetId: { type: String, default: null },
    /** Why: required for every action, so the trail answers more than "who". */
    reason: { type: String, required: true },
    /** What changed, e.g. `{ plan: { from: 'growth', to: 'pro' } }`. */
    detail: { type: Schema.Types.Mixed, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
schema.index({ createdAt: -1 });
schema.index({ businessId: 1, createdAt: -1 });

export const AdminAction = model('AdminAction', schema);
