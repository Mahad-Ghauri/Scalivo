import { Schema, model } from 'mongoose';

/**
 * Owners, staff, and admins — the accounts that log in with a password.
 *
 * Customers are deliberately absent: they are `Client` records keyed on a phone
 * number, with no password and no signup. That asymmetry is what makes "zero
 * manual data entry" possible.
 */
const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
    name: { type: String, default: null },
    role: { type: String, enum: ['staff', 'owner', 'admin'], required: true },

    /** Which tenants this user may touch. Admins bypass this; nobody else does. */
    businessIds: { type: [String], default: [] },

    /**
     * FCM registration tokens, one per device the owner has logged in on.
     *
     * A list rather than a single value because Session Health is the one alert
     * that must not be missed: an owner with a phone and a tablet should get the
     * "WhatsApp is down" push on both. Tokens rotate silently on the device, so
     * this is append-on-login and prune-on-send-failure, never authoritative.
     */
    fcmTokens: { type: [String], default: [] },

    /**
     * Carried on every token as `tokenVersion`; a token whose version is not
     * the current one is refused (auth/sessions.ts). Incrementing it ends every
     * session this user has: a password reset, a deactivation, or losing a
     * business to an ownership transfer.
     */
    tokenVersion: { type: Number, default: 0 },

    /** Set by a Scalivo admin, for abuse, fraud or a written request — never for non-payment. */
    disabled: {
      type: { at: { type: Date, required: true }, reason: { type: String, required: true }, _id: false },
      default: null,
    },
  },
  { timestamps: true },
);

userSchema.index(
  { fcmTokens: 1 },
  { unique: true, partialFilterExpression: { 'fcmTokens.0': { $exists: true } } },
);

export const User = model('User', userSchema);
