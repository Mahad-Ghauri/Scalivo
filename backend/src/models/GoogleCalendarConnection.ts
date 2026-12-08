import { Schema, model } from 'mongoose';

/**
 * One business's link to one Google account (plan 3.6).
 *
 * The refresh token is sealed (google/seal.ts) and never leaves the server. The
 * calendars array is the owner's mapping: each Google calendar either blocks one
 * staff member (staffId) or the whole business (staffId null), and each staff
 * member has at most one calendar. Unmapped calendars are not stored.
 */
const mappedCalendarSchema = new Schema(
  {
    calendarId: { type: String, required: true },
    summary: { type: String, default: '' },
    /** null: the whole-business calendar. Busy there blocks everyone. */
    staffId: { type: String, default: null },
    /** Google's incremental cursor. null: the next pass is a full sync. */
    syncToken: { type: String, default: null },
    /** When the last full sync ran; the window slides forward with a daily full sync. */
    fullSyncAt: { type: Date, default: null },
    lastSyncedAt: { type: Date, default: null },
    /** Whether Scalivo may write appointments here (Google accessRole writer or owner). */
    writable: { type: Boolean, default: true },
  },
  { _id: false },
);

const googleCalendarConnectionSchema = new Schema(
  {
    businessId: { type: String, required: true, unique: true },
    connectedBy: { type: String, required: true },
    /** The account's primary calendar id, which is its email address: shown so the owner knows which account. */
    accountEmail: { type: String, default: null },
    refreshTokenSealed: { type: String, required: true },
    /** active, or reconnect: Google refused the token and the owner has to connect again. */
    status: { type: String, enum: ['active', 'reconnect'], default: 'active' },
    calendars: { type: [mappedCalendarSchema], default: [] },
    /** Off by default: a client's number in a calendar that may be shared is the owner's call. */
    includePhone: { type: Boolean, default: false },

    lastSyncAt: { type: Date, default: null },
    lastSyncOk: { type: Boolean, default: null },
    lastError: { type: String, default: null },

    /** Bookings changed after this have not been pushed to Google yet. */
    outboundCursor: { type: Date, default: null },
    /** Every booking in the window re-checked; null forces one (after a mapping change). */
    outboundFullAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export const GoogleCalendarConnection = model('GoogleCalendarConnection', googleCalendarConnectionSchema);
