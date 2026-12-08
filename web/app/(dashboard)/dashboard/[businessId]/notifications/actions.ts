'use server';

import { ApiError, fetchApi } from '@/lib/api-client';
import type { InboxPage } from '@/lib/inbox';

/*
 * Server actions are public endpoints: every argument is checked here before it
 * becomes part of an API path, and the backend scopes each call to the signed-in
 * owner's own businesses and their own read state.
 */

const BUSINESS_ID = /^[a-zA-Z0-9_-]{1,80}$/;
const OBJECT_ID = /^[a-f0-9]{24}$/i;

export type ReadResult = { ok: true; unread: number } | { ok: false; error: string };

/** Null when it could not be counted: the bell keeps what it last showed. */
export async function unreadCountAction(businessId: string): Promise<number | null> {
  if (!BUSINESS_ID.test(businessId)) return null;
  try {
    const { unread } = await fetchApi<{ unread: number }>(`/businesses/${businessId}/notifications/unread-count`, {
      cache: 'no-store',
    });
    return unread;
  } catch {
    return null;
  }
}

/** `ids` to mark those, or 'all'. Returned, not thrown, so the message reaches the browser. */
export async function markNotificationsReadAction(businessId: string, ids: string[] | 'all'): Promise<ReadResult> {
  if (!BUSINESS_ID.test(businessId)) return { ok: false, error: 'Invalid business.' };
  if (ids !== 'all' && (ids.length === 0 || ids.length > 200 || !ids.every((id) => OBJECT_ID.test(id)))) {
    return { ok: false, error: 'Invalid notification.' };
  }
  try {
    const { unread } = await fetchApi<{ unread: number }>(`/businesses/${businessId}/notifications/read`, {
      method: 'POST',
      body: JSON.stringify(ids === 'all' ? { all: true } : { ids }),
    });
    return { ok: true, unread };
  } catch (err) {
    if (err instanceof ApiError && err.status < 500) return { ok: false, error: err.message };
    return { ok: false, error: 'Could not mark that as read. Please try again.' };
  }
}

export async function olderNotificationsAction(
  businessId: string,
  before: string,
  unreadOnly: boolean,
): Promise<InboxPage | null> {
  if (!BUSINESS_ID.test(businessId) || !OBJECT_ID.test(before)) return null;
  try {
    return await fetchApi<InboxPage>(`/businesses/${businessId}/notifications`, {
      params: { before, unread: unreadOnly ? 'true' : undefined },
      cache: 'no-store',
    });
  } catch {
    return null;
  }
}
