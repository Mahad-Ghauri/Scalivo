import { env } from '../config/env.js';

/**
 * Google Calendar sync (plan 3.6) is optional, like push and image storage.
 *
 * With none of GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REDIRECT_URI set
 * the routes answer 503 "not configured" and the job does nothing. Read on every
 * call rather than captured at import, so a test can switch it off.
 */
export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
}

export function googleConfig(): GoogleConfig | null {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI } = env;
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI) return null;
  return {
    clientId: GOOGLE_CLIENT_ID,
    clientSecret: GOOGLE_CLIENT_SECRET,
    redirectUri: GOOGLE_REDIRECT_URI,
  };
}

/**
 * The two narrowest scopes that do the job:
 * - calendarlist.readonly: list the account's calendars so the owner can map them.
 * - calendar.events: read busy events and write Scalivo's appointments.
 * Neither can change calendar settings, sharing, or other people's calendars.
 */
export const GOOGLE_SCOPES = [
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.events',
] as const;

/** How far ahead Google busy time becomes Scalivo blocked time, and bookings go the other way. */
export const SYNC_HORIZON_DAYS = 60;
/** Yesterday is still synced, so an appointment running past midnight keeps its block. */
export const SYNC_LOOKBACK_DAYS = 1;
