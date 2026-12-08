import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

/**
 * The OAuth `state` parameter, signed.
 *
 * Google sends it back unchanged on the callback, which arrives as a bare browser
 * navigation with no Scalivo session. The signature is what binds that callback
 * to the owner and business that asked for it: without it anyone could attach
 * their own Google account to someone else's salon. Ten minutes is plenty for a
 * consent screen and short enough that a leaked URL is soon useless.
 */
export const STATE_TTL_MS = 10 * 60_000;

export interface ConnectState {
  businessId: string;
  userId: string;
}

function key(): Buffer {
  return Buffer.from(hkdfSync('sha256', env.JWT_SECRET, 'scalivo', 'google-calendar/oauth-state', 32));
}

function mac(body: string): string {
  return createHmac('sha256', key()).update(body).digest('base64url');
}

export function signState(state: ConnectState, now = Date.now()): string {
  const body = Buffer.from(
    JSON.stringify({ b: state.businessId, u: state.userId, e: now + STATE_TTL_MS, n: randomBytes(8).toString('hex') }),
  ).toString('base64url');
  return `${body}.${mac(body)}`;
}

export function verifyState(value: string, now = Date.now()): ConnectState | null {
  const [body, signature] = value.split('.');
  if (!body || !signature) return null;
  const expected = Buffer.from(mac(body));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as {
      b?: unknown;
      u?: unknown;
      e?: unknown;
    };
    if (typeof parsed.b !== 'string' || typeof parsed.u !== 'string' || typeof parsed.e !== 'number') return null;
    if (parsed.e < now) return null;
    return { businessId: parsed.b, userId: parsed.u };
  } catch {
    return null;
  }
}
