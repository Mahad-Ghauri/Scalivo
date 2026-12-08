'use server';

import { revalidatePath } from 'next/cache';
import type { ClientLoyalty, LoyaltyReward, LoyaltySettings } from '@scalivo/shared';
import { ApiError, fetchApi } from '../api-client';

/**
 * Loyalty rewards (3.5). Every write here is owner-only on the server; the
 * pages also hide the controls from anybody else, but the API is the guard.
 *
 * Failures are returned, not thrown: a thrown server-action error loses its
 * message in production, and "Not enough points" is the message that matters.
 */

export type LoyaltyResult<T> = { ok: true; data: T } | { ok: false; error: string };

function failure(err: unknown, fallback: string): { ok: false; error: string } {
  if (err instanceof ApiError && err.status < 500) {
    const data = err.data as { fields?: Record<string, string> } | null;
    const field = data?.fields ? Object.values(data.fields)[0] : undefined;
    return { ok: false, error: err.status === 403 ? 'Only the business owner can do this.' : (field ?? err.message) };
  }
  return { ok: false, error: fallback };
}

export async function setPointsRateAction(
  businessId: string,
  pointsPer100: number,
): Promise<LoyaltyResult<LoyaltySettings>> {
  try {
    const data = await fetchApi<LoyaltySettings>(`/businesses/${businessId}/loyalty`, {
      method: 'PATCH',
      body: JSON.stringify({ pointsPer100 }),
    });
    revalidatePath(`/dashboard/${businessId}/loyalty`);
    return { ok: true, data };
  } catch (err) {
    return failure(err, 'Could not save the rate. Try again.');
  }
}

export interface RewardInput {
  name: string;
  pointsCost: number;
  description: string | null;
  active: boolean;
}

export async function saveRewardAction(
  businessId: string,
  rewardId: string | null,
  input: Partial<RewardInput>,
): Promise<LoyaltyResult<LoyaltyReward>> {
  try {
    const data = await fetchApi<LoyaltyReward>(
      rewardId
        ? `/businesses/${businessId}/loyalty/rewards/${encodeURIComponent(rewardId)}`
        : `/businesses/${businessId}/loyalty/rewards`,
      { method: rewardId ? 'PATCH' : 'POST', body: JSON.stringify(input) },
    );
    revalidatePath(`/dashboard/${businessId}/loyalty`);
    return { ok: true, data };
  } catch (err) {
    return failure(err, 'Could not save the reward. Try again.');
  }
}

export async function deleteRewardAction(businessId: string, rewardId: string): Promise<LoyaltyResult<null>> {
  try {
    await fetchApi(`/businesses/${businessId}/loyalty/rewards/${encodeURIComponent(rewardId)}`, {
      method: 'DELETE',
    });
    revalidatePath(`/dashboard/${businessId}/loyalty`);
    return { ok: true, data: null };
  } catch (err) {
    return failure(err, 'Could not remove the reward. Try again.');
  }
}

export async function redeemRewardAction(
  businessId: string,
  clientId: string,
  rewardId: string,
): Promise<LoyaltyResult<ClientLoyalty>> {
  try {
    const res = await fetchApi<{ loyalty: ClientLoyalty }>(
      `/businesses/${businessId}/clients/${encodeURIComponent(clientId)}/loyalty/redemptions`,
      { method: 'POST', body: JSON.stringify({ rewardId }) },
    );
    return { ok: true, data: res.loyalty };
  } catch (err) {
    return failure(err, 'Could not redeem the reward. Try again.');
  }
}

export async function undoRedemptionAction(
  businessId: string,
  clientId: string,
  redemptionId: string,
): Promise<LoyaltyResult<ClientLoyalty>> {
  try {
    const res = await fetchApi<{ loyalty: ClientLoyalty }>(
      `/businesses/${businessId}/clients/${encodeURIComponent(clientId)}/loyalty/redemptions/${encodeURIComponent(redemptionId)}`,
      { method: 'DELETE' },
    );
    return { ok: true, data: res.loyalty };
  } catch (err) {
    return failure(err, 'Could not undo the redemption. Try again.');
  }
}
