import { Schema, model } from 'mongoose';
import { BRIEFING_DETAIL, BRIEFING_FREQUENCY } from '@scalivo/shared';

/**
 * What the Learning Layer (plan 3.4) knows about one business: the owner's
 * overrides, what it has learned, and why it changed its mind.
 *
 * Its own collection rather than more fields on Business.agent, because this is
 * written by the briefing pass on its own schedule, and a write here must never
 * race an owner editing their business profile.
 */
const agentProfileSchema = new Schema(
  {
    businessId: { type: String, required: true, unique: true },

    /** The owner's choice. 'auto' hands it to the learning below. */
    frequency: {
      type: String,
      enum: Object.values(BRIEFING_FREQUENCY),
      default: BRIEFING_FREQUENCY.AUTO,
    },
    detail: { type: String, enum: Object.values(BRIEFING_DETAIL), default: BRIEFING_DETAIL.AUTO },

    /** What 'auto' currently resolves to. Starts where the product starts: every day, in full. */
    learnedCadence: { type: String, enum: ['daily', 'notable'], default: 'daily' },
    learnedDetail: { type: String, enum: ['short', 'full'], default: 'full' },

    /**
     * The audit trail: every switch, by the learning or by the owner, newest last.
     * Capped (see agent/learning.ts) — it is an explanation, not a log.
     */
    changes: {
      type: [
        {
          at: { type: Date, required: true },
          field: { type: String, enum: ['frequency', 'detail'], required: true },
          from: { type: String, required: true },
          to: { type: String, required: true },
          reason: { type: String, required: true },
          by: { type: String, enum: ['learning', 'owner'], required: true },
          _id: false,
        },
      ],
      default: [],
    },
  },
  { timestamps: true },
);

export const AgentProfile = model('AgentProfile', agentProfileSchema);
