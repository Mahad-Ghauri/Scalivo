'use server';

import { ApiError, fetchApi } from '@/lib/api-client';

type Result = { ok: true } | { ok: false; error: string };

/**
 * Returned, not thrown: Next strips thrown action messages in production, and
 * the API's refusals (such as the plan's staff limit) are written for the owner.
 */
async function save(path: string, method: 'POST' | 'PATCH', payload: unknown): Promise<Result> {
  try {
    await fetchApi(path, { method, body: JSON.stringify(payload) });
    return { ok: true };
  } catch (error) {
    if (error instanceof ApiError && error.status < 500) return { ok: false, error: error.message };
    return { ok: false, error: 'Failed to save staff member.' };
  }
}

export async function createStaffAction(businessId: string, payload: unknown) {
  return save(`/businesses/${businessId}/staff`, 'POST', payload);
}

export async function updateStaffAction(businessId: string, staffId: string, payload: unknown) {
  return save(`/businesses/${businessId}/staff/${staffId}`, 'PATCH', payload);
}
