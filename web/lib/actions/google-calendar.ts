'use server';

import { ApiError, fetchApi } from '../api-client';

/** GET /businesses/:id/google-calendar (backend/src/google/routes.ts). */
export type GoogleCalendarStatus = {
  configured: boolean;
  connection: {
    accountEmail: string | null;
    status: 'active' | 'reconnect';
    includePhone: boolean;
    lastSyncAt: string | null;
    lastSyncOk: boolean | null;
    lastError: string | null;
    calendars: {
      calendarId: string;
      summary: string;
      staffId: string | null;
      writable: boolean;
      lastSyncedAt: string | null;
    }[];
  } | null;
  available: { id: string; summary: string; primary: boolean; writable: boolean }[] | null;
  availableError: string | null;
  staff: { id: string; name: string }[];
};

export type GoogleMapping = { calendarId: string; staffId: string | null };

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const message = (error: unknown, fallback: string) =>
  error instanceof ApiError && error.status !== 500 ? error.message : fallback;

export async function getGoogleCalendarAction(businessId: string): Promise<GoogleCalendarStatus | null> {
  try {
    return await fetchApi<GoogleCalendarStatus>(`/businesses/${businessId}/google-calendar`, { cache: 'no-store' });
  } catch {
    return null;
  }
}

/** The Google consent URL; the browser goes there next. */
export async function connectGoogleCalendarAction(businessId: string): Promise<Result<{ url: string }>> {
  try {
    const { url } = await fetchApi<{ url: string }>(`/businesses/${businessId}/google-calendar/connect`, {
      method: 'POST',
    });
    return { ok: true, url };
  } catch (error) {
    return { ok: false, error: message(error, 'Could not start connecting Google Calendar. Try again.') };
  }
}

export async function saveGoogleMappingAction(
  businessId: string,
  calendars: GoogleMapping[],
  includePhone: boolean,
): Promise<Result> {
  try {
    await fetchApi(`/businesses/${businessId}/google-calendar`, {
      method: 'PUT',
      body: JSON.stringify({ calendars, includePhone }),
    });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: message(error, 'Could not save. Try again.') };
  }
}

export async function syncGoogleCalendarAction(businessId: string): Promise<Result> {
  try {
    await fetchApi(`/businesses/${businessId}/google-calendar/sync`, { method: 'POST' });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: message(error, 'Google Calendar could not be reached. Try again.') };
  }
}

export async function disconnectGoogleCalendarAction(businessId: string): Promise<Result> {
  try {
    await fetchApi(`/businesses/${businessId}/google-calendar`, { method: 'DELETE' });
    return { ok: true };
  } catch (error) {
    return { ok: false, error: message(error, 'Could not disconnect. Try again.') };
  }
}
