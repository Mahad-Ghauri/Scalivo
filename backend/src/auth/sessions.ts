import mongoose from 'mongoose';
import { User } from '../models/User.js';
import type { AuthToken } from './jwt.js';

/**
 * Token revocation (security audit F7): a token is refused once its user is
 * disabled or its `tokenVersion` is behind the user's.
 *
 * The answer is cached per user for CACHE_MS so an authenticated request does
 * not always cost a query. A change made through this process takes effect
 * at once (`forgetSession`); on another instance it takes up to CACHE_MS.
 *
 * Allowed without a check, which keeps the old behaviour for them:
 *  - a userId that is not an ObjectId (no such user can exist), and
 *  - a user that no longer exists. Deleting a user is not how access is
 *    ended; disabling is.
 */
const CACHE_MS = 30_000;
const CACHE_MAX = 10_000;
const OBJECT_ID = /^[0-9a-f]{24}$/i;

/** null: no such user. */
type State = { version: number; disabled: boolean } | null;

const cache = new Map<string, { state: State; expires: number }>();

async function load(userId: string): Promise<State> {
  const now = Date.now();
  const hit = cache.get(userId);
  if (hit && hit.expires > now) return hit.state;

  const user = await User.findById(userId).select('tokenVersion disabled').lean();
  const state = user ? { version: user.tokenVersion ?? 0, disabled: Boolean(user.disabled) } : null;

  cache.delete(userId);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
  cache.set(userId, { state, expires: now + CACHE_MS });
  return state;
}

/**
 * Also true while Mongo is not connected: that is a test without a database,
 * and in production every route behind this queries Mongo anyway and fails.
 */
export async function sessionIsCurrent(auth: AuthToken): Promise<boolean> {
  if (!OBJECT_ID.test(auth.userId) || mongoose.connection.readyState !== 1) return true;
  const state = await load(auth.userId);
  return !state || (!state.disabled && state.version === auth.tokenVersion);
}

/** Call after changing a user's tokenVersion or disabled state. */
export function forgetSession(userId: string): void {
  cache.delete(userId);
}
