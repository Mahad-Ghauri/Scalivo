import { GOOGLE_SCOPES, type GoogleConfig } from './config.js';

/**
 * A tiny client for the five Google endpoints Scalivo needs, over plain fetch.
 *
 * Not `googleapis`: that package is ~100 MB of generated clients for every Google
 * API, for what is here two OAuth calls and four REST calls. Plain fetch also
 * makes the transport one swappable function, which is how the tests stand in
 * for Google without a network.
 */

export type GoogleFetch = (url: string, init: RequestInit) => Promise<Response>;

let transport: GoogleFetch = (url, init) => fetch(url, init);

/** Tests replace the network; pass null to restore the real one. */
export function useGoogleFetch(fn: GoogleFetch | null): void {
  transport = fn ?? ((url, init) => fetch(url, init));
}

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const CALENDAR_API = 'https://www.googleapis.com/calendar/v3';
const TIMEOUT_MS = 10_000;

export class GoogleApiError extends Error {
  constructor(
    readonly status: number,
    readonly reason: string,
  ) {
    super(`google ${status}: ${reason}`);
    this.name = 'GoogleApiError';
  }
}

/** The refresh token no longer works (revoked, expired, password changed): the owner must reconnect. */
export class GoogleAuthRevoked extends Error {
  constructor() {
    super('google refresh token was revoked');
    this.name = 'GoogleAuthRevoked';
  }
}

async function call<T>(url: string, init: RequestInit): Promise<T> {
  const res = await transport(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const reason =
      (body as { error?: { message?: string } | string } | null)?.error === undefined
        ? res.statusText
        : typeof (body as { error: unknown }).error === 'string'
          ? ((body as { error: string }).error)
          : ((body as { error: { message?: string } }).error.message ?? res.statusText);
    throw new GoogleApiError(res.status, String(reason || 'error'));
  }
  return body as T;
}

export function authorizationUrl(config: GoogleConfig, state: string): string {
  const params = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    // Offline + consent: the only way Google is guaranteed to return a refresh
    // token, including for an owner reconnecting the same account.
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
  });
  return `${AUTH_URL}?${params}`;
}

export interface TokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
}

function form(values: Record<string, string>): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(values).toString(),
  };
}

export function exchangeCode(config: GoogleConfig, code: string): Promise<TokenResponse> {
  return call<TokenResponse>(
    TOKEN_URL,
    form({
      code,
      client_id: config.clientId,
      client_secret: config.clientSecret,
      redirect_uri: config.redirectUri,
      grant_type: 'authorization_code',
    }),
  );
}

export async function refreshAccessToken(config: GoogleConfig, refreshToken: string): Promise<TokenResponse> {
  try {
    return await call<TokenResponse>(
      TOKEN_URL,
      form({
        refresh_token: refreshToken,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        grant_type: 'refresh_token',
      }),
    );
  } catch (err) {
    if (err instanceof GoogleApiError && (err.status === 400 || err.status === 401) && /invalid_grant|unauthorized/i.test(err.reason))
      throw new GoogleAuthRevoked();
    throw err;
  }
}

/** Best effort: a token that is already dead is not an error worth surfacing. */
export async function revokeToken(token: string): Promise<void> {
  try {
    await call(REVOKE_URL, form({ token }));
  } catch {
    // Revoked already, or Google is down: the token is deleted on our side either way.
  }
}

export interface GoogleCalendarListEntry {
  id: string;
  summary: string;
  primary?: boolean;
  accessRole: 'freeBusyReader' | 'reader' | 'writer' | 'owner';
  timeZone?: string;
}

const bearer = (accessToken: string) => ({ Authorization: `Bearer ${accessToken}` });

export async function listCalendars(accessToken: string): Promise<GoogleCalendarListEntry[]> {
  const out: GoogleCalendarListEntry[] = [];
  let pageToken: string | undefined;
  for (let page = 0; page < 10; page++) {
    const params = new URLSearchParams({ maxResults: '250', minAccessRole: 'reader' });
    if (pageToken) params.set('pageToken', pageToken);
    const res = await call<{ items?: GoogleCalendarListEntry[]; nextPageToken?: string }>(
      `${CALENDAR_API}/users/me/calendarList?${params}`,
      { headers: bearer(accessToken) },
    );
    out.push(...(res.items ?? []));
    pageToken = res.nextPageToken;
    if (!pageToken) break;
  }
  return out;
}

export interface GoogleEventTime {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}

export interface GoogleEvent {
  id: string;
  status?: 'confirmed' | 'tentative' | 'cancelled';
  summary?: string;
  description?: string;
  start?: GoogleEventTime;
  end?: GoogleEventTime;
  transparency?: 'opaque' | 'transparent';
  attendees?: { self?: boolean; responseStatus?: string }[];
  extendedProperties?: { private?: Record<string, string>; shared?: Record<string, string> };
}

export interface EventPage {
  items: GoogleEvent[];
  nextPageToken?: string;
  nextSyncToken?: string;
}

export type EventQuery = { syncToken: string } | { timeMin: Date; timeMax: Date };

/** Throws GoogleApiError with status 410 when the sync token has expired: do a full sync. */
export async function listEvents(
  accessToken: string,
  calendarId: string,
  query: EventQuery,
  pageToken?: string,
): Promise<EventPage> {
  const params = new URLSearchParams({ singleEvents: 'true', maxResults: '250' });
  if ('syncToken' in query) params.set('syncToken', query.syncToken);
  else {
    params.set('timeMin', query.timeMin.toISOString());
    params.set('timeMax', query.timeMax.toISOString());
  }
  if (pageToken) params.set('pageToken', pageToken);
  const res = await call<{ items?: GoogleEvent[]; nextPageToken?: string; nextSyncToken?: string }>(
    `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events?${params}`,
    { headers: bearer(accessToken) },
  );
  return {
    items: res.items ?? [],
    ...(res.nextPageToken && { nextPageToken: res.nextPageToken }),
    ...(res.nextSyncToken && { nextSyncToken: res.nextSyncToken }),
  };
}

export interface EventBody {
  id?: string;
  summary: string;
  description: string;
  start: GoogleEventTime;
  end: GoogleEventTime;
  extendedProperties: { private: Record<string, string> };
  transparency?: 'opaque';
  reminders?: { useDefault: boolean };
}

export function insertEvent(accessToken: string, calendarId: string, event: EventBody): Promise<GoogleEvent> {
  return call<GoogleEvent>(`${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events?sendUpdates=none`, {
    method: 'POST',
    headers: { ...bearer(accessToken), 'Content-Type': 'application/json' },
    body: JSON.stringify(event),
  });
}

export function updateEvent(
  accessToken: string,
  calendarId: string,
  eventId: string,
  event: EventBody,
): Promise<GoogleEvent> {
  return call<GoogleEvent>(
    `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`,
    {
      method: 'PUT',
      headers: { ...bearer(accessToken), 'Content-Type': 'application/json' },
      // A PUT revives an event someone deleted in Google, which is what we want
      // while the appointment still exists in Scalivo.
      body: JSON.stringify({ ...event, status: 'confirmed' }),
    },
  );
}

/** Already gone (404) or deleted (410) counts as done. */
export async function deleteEvent(accessToken: string, calendarId: string, eventId: string): Promise<void> {
  try {
    await call(
      `${CALENDAR_API}/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(eventId)}?sendUpdates=none`,
      { method: 'DELETE', headers: bearer(accessToken) },
    );
  } catch (err) {
    if (err instanceof GoogleApiError && (err.status === 404 || err.status === 410)) return;
    throw err;
  }
}
