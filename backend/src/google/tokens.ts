import { GoogleCalendarConnection } from '../models/GoogleCalendarConnection.js';
import { logger } from '../lib/logger.js';
import { GoogleAuthRevoked, refreshAccessToken } from './api.js';
import { googleConfig } from './config.js';
import { open } from './seal.js';

/**
 * Access tokens live an hour and are never stored: each is minted from the
 * sealed refresh token and cached in memory until a minute before expiry.
 * Keyed by business and refresh token, so a reconnect never reuses the old one.
 */
const cache = new Map<string, { sealed: string; token: string; expiresAt: number }>();

export class GoogleNotConfigured extends Error {
  constructor() {
    super('Google Calendar sync is not configured');
    this.name = 'GoogleNotConfigured';
  }
}

export interface TokenSource {
  businessId: string;
  refreshTokenSealed: string;
}

export async function accessTokenFor(connection: TokenSource, now = Date.now()): Promise<string> {
  const config = googleConfig();
  if (!config) throw new GoogleNotConfigured();
  const hit = cache.get(connection.businessId);
  if (hit && hit.sealed === connection.refreshTokenSealed && hit.expiresAt - 60_000 > now) return hit.token;

  const refreshToken = open(connection.refreshTokenSealed);
  if (!refreshToken) {
    await markReconnect(connection.businessId, 'The stored Google sign-in could not be read. Connect again.');
    throw new GoogleAuthRevoked();
  }
  try {
    const fresh = await refreshAccessToken(config, refreshToken);
    cache.set(connection.businessId, {
      sealed: connection.refreshTokenSealed,
      token: fresh.access_token,
      expiresAt: now + fresh.expires_in * 1000,
    });
    return fresh.access_token;
  } catch (err) {
    if (err instanceof GoogleAuthRevoked) {
      await markReconnect(connection.businessId, 'Google stopped accepting Scalivo’s access. Connect again.');
    }
    throw err;
  }
}

export function forgetAccessToken(businessId: string): void {
  cache.delete(businessId);
}

/** Sync stops until the owner connects again; their mapping is kept for that moment. */
export async function markReconnect(businessId: string, message: string): Promise<void> {
  forgetAccessToken(businessId);
  await GoogleCalendarConnection.updateOne(
    { businessId },
    { $set: { status: 'reconnect', lastSyncOk: false, lastError: message } },
  );
  logger.warn({ businessId }, 'google calendar needs reconnecting');
}
