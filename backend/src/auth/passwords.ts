import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { env } from '../config/env.js';
import { PasswordReset } from '../models/PasswordReset.js';
import { User } from '../models/User.js';
import { forgetSession } from './sessions.js';

export const hashPassword = (plain: string) => bcrypt.hash(plain, 10);

export const RESET_LINK_MS = 60 * 60 * 1000;
/** A new owner may not see the message for a while. */
export const SETUP_LINK_MS = 72 * 60 * 60 * 1000;

const sha256 = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/**
 * Issues a link and returns it once; it is not stored anywhere readable.
 * Any earlier link for the same user stops working, so only the newest one
 * the admin sent is live.
 *
 * The token travels in the fragment, which browsers never send to a server,
 * so it stays out of access logs and Referer headers.
 */
export async function issuePasswordLink(userId: string, createdBy: string, ttlMs: number) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + ttlMs);
  await PasswordReset.deleteMany({ userId });
  await PasswordReset.create({ userId, tokenHash: sha256(token), expiresAt, createdBy });
  return { url: `${env.WEB_URL}/reset-password#token=${token}`, expiresAt };
}

/**
 * Sets the password and ends every session the user had. False when the
 * token is unknown, used or expired; those are not told apart.
 */
export async function redeemPasswordLink(token: string, password: string): Promise<boolean> {
  const link = await PasswordReset.findOneAndDelete({ tokenHash: sha256(token), expiresAt: { $gt: new Date() } }).lean();
  if (!link) return false;
  const result = await User.updateOne(
    { _id: link.userId },
    { $set: { passwordHash: await hashPassword(password) }, $inc: { tokenVersion: 1 } },
  );
  await PasswordReset.deleteMany({ userId: link.userId });
  forgetSession(link.userId);
  return result.matchedCount === 1;
}
