import { Schema, model } from 'mongoose';

/**
 * A one-time link to set a password, issued by a Scalivo admin (password
 * reset, or a new owner after an ownership transfer).
 *
 * Only the SHA-256 of the token is stored, so a database read does not hand
 * out working links. Single use: redeeming deletes the row. Mongo's TTL
 * monitor removes expired rows; the redeem query also checks `expiresAt`,
 * because that monitor runs only once a minute.
 */
const passwordResetSchema = new Schema(
  {
    userId: { type: String, required: true, index: true },
    tokenHash: { type: String, required: true, unique: true },
    expiresAt: { type: Date, required: true, index: { expireAfterSeconds: 0 } },
    /** The admin who issued it. */
    createdBy: { type: String, required: true },
  },
  { timestamps: true },
);

export const PasswordReset = model('PasswordReset', passwordResetSchema);
