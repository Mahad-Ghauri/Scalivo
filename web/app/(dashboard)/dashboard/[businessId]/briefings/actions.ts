'use server';

import { revalidatePath } from 'next/cache';
import {
  BRIEFING_READ_VIA,
  type BriefingDetail,
  type BriefingEngagementEvent,
  type BriefingFrequency,
} from '@scalivo/shared';
import { ApiError, fetchApi } from '@/lib/api-client';

export type AgentResult = { ok: true } | { ok: false; error: string };

/** Returned, not thrown — a thrown server-action error reaches the browser with its message stripped. */
export async function markBriefingReadAction(
  businessId: string,
  briefingId: string,
): Promise<AgentResult> {
  try {
    await fetchApi(`/businesses/${businessId}/agent/briefings/${briefingId}/read`, {
      method: 'POST',
      // The dashboard has no notification to open it from: always the list.
      body: JSON.stringify({ via: BRIEFING_READ_VIA.LIST }),
    });
  } catch (err) {
    if (err instanceof ApiError && err.status < 500) return { ok: false, error: err.message };
    return { ok: false, error: 'Could not mark that as read.' };
  }
  revalidatePath(`/dashboard/${businessId}/briefings`);
  revalidatePath(`/dashboard/${businessId}`);
  return { ok: true };
}

/**
 * "Show more" or a link followed — the Learning Layer's detail signal
 * (backend agent/learning.ts). Also marks the briefing read. Failures are
 * swallowed by the caller: a lost signal must never get in the owner's way.
 */
export async function recordBriefingEngagementAction(
  businessId: string,
  briefingId: string,
  event: BriefingEngagementEvent,
): Promise<AgentResult> {
  try {
    await fetchApi(`/businesses/${businessId}/agent/briefings/${briefingId}/engagement`, {
      method: 'POST',
      body: JSON.stringify({ event }),
    });
  } catch (err) {
    if (err instanceof ApiError && err.status < 500) return { ok: false, error: err.message };
    return { ok: false, error: 'Could not record that.' };
  }
  revalidatePath(`/dashboard/${businessId}/briefings`);
  revalidatePath(`/dashboard/${businessId}`);
  return { ok: true };
}

export async function setAgentSettingsAction(
  businessId: string,
  settings: {
    enabled?: boolean;
    hour?: number;
    frequency?: BriefingFrequency;
    detail?: BriefingDetail;
  },
): Promise<AgentResult> {
  try {
    await fetchApi(`/businesses/${businessId}/agent/settings`, {
      method: 'PATCH',
      // Stringified because fetchApi only sets the JSON content-type for a string body.
      body: JSON.stringify(settings),
    });
  } catch (err) {
    if (err instanceof ApiError && err.status < 500) return { ok: false, error: err.message };
    return { ok: false, error: 'Could not change that setting. Please try again.' };
  }
  revalidatePath(`/dashboard/${businessId}/briefings`);
  return { ok: true };
}
