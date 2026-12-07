import jwt from 'jsonwebtoken';
import type { UserRole } from '@scalivo/shared';
import { env } from '../config/env.js';

/**
 * What every authenticated request carries.
 *
 * `businessIds` is on the token rather than looked up per request so tenant
 * scoping costs nothing — which matters, because a scope check that is
 * expensive is a scope check someone will eventually skip.
 */
export interface AuthToken {
  userId: string;
  role: UserRole;
  businessIds: string[];
  /** User.tokenVersion when the token was issued. Absent on older tokens, which means 0. */
  tokenVersion: number;
}

const TTL = '7d';

/**
 * Pinned, on both sides (4.2).
 *
 * `verify` without this accepts any algorithm the key type can support, so the
 * token itself gets a say in how it is checked — and an attacker who can choose
 * the algorithm has removed a decision that should only ever be ours. Current
 * jsonwebtoken already refuses `alg: none`, which is the famous version of this
 * bug; pinning is what stops the next one being our problem.
 *
 * Revocation is not here: `tokenVersion` is a claim like any other, and
 * requireAuth compares it with the user's current one (auth/sessions.ts).
 */
const ALGORITHM = 'HS256' as const;

/** `tokenVersion` defaults to 0, the version every user starts at. */
export function signToken(payload: Omit<AuthToken, 'tokenVersion'> & { tokenVersion?: number | undefined }): string {
  return jwt.sign({ ...payload, tokenVersion: payload.tokenVersion ?? 0 }, env.JWT_SECRET, { expiresIn: TTL, algorithm: ALGORITHM });
}

/** Throws on a tampered, expired, or wrong-secret token. */
export function verifyToken(token: string): AuthToken {
  const decoded = jwt.verify(token, env.JWT_SECRET, {
    algorithms: [ALGORITHM],
  }) as jwt.JwtPayload & Partial<AuthToken>;

  if (!decoded.userId || !decoded.role) throw new Error('token missing required claims');

  return {
    userId: decoded.userId,
    role: decoded.role,
    businessIds: decoded.businessIds ?? [],
    tokenVersion: decoded.tokenVersion ?? 0,
  };
}
