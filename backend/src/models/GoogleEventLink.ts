import { Schema, model } from 'mongoose';

/**
 * Which Google event mirrors which booking (outbound sync).
 *
 * A separate collection rather than fields on Booking: the booking flows never
 * have to know Google exists, and disconnecting deletes these rows wholesale.
 *
 * `hash` is the event as last written; a booking whose desired event hashes the
 * same is skipped, which is what makes re-running a pass free. `generation`
 * feeds the client-chosen event id, so a retried insert after a crash collides
 * (409) with its own earlier success instead of creating a duplicate.
 */
const googleEventLinkSchema = new Schema(
  {
    businessId: { type: String, required: true },
    bookingId: { type: String, required: true },
    calendarId: { type: String, default: null },
    eventId: { type: String, default: null },
    generation: { type: Number, default: 0 },
    hash: { type: String, default: null },
    /** synced, or failed: retried at nextAttemptAt with backoff. */
    state: { type: String, enum: ['synced', 'failed'], default: 'synced' },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: null },
    lastError: { type: String, default: null },
  },
  { timestamps: true },
);

googleEventLinkSchema.index({ businessId: 1, bookingId: 1 }, { unique: true });
googleEventLinkSchema.index({ businessId: 1, state: 1, nextAttemptAt: 1 });

export const GoogleEventLink = model('GoogleEventLink', googleEventLinkSchema);
