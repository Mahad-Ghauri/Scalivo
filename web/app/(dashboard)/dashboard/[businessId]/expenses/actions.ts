'use server';

import { revalidatePath } from 'next/cache';
import type { ExpenseInput } from '@scalivo/shared';
import { ApiError, fetchApi } from '@/lib/api-client';

export type ExpenseResult = { ok: true } | { ok: false; error: string; fields?: Record<string, string> };

function failure(error: unknown): ExpenseResult {
  // Returned, not thrown: Next strips thrown action messages in production.
  if (error instanceof ApiError && error.status < 500) {
    const fields = (error.data as { fields?: Record<string, string> } | null)?.fields;
    return {
      ok: false,
      error: (fields && Object.values(fields)[0]) || error.message,
      ...(fields ? { fields } : {}),
    };
  }
  return { ok: false, error: 'Could not save. Please try again.' };
}

export async function saveExpenseAction(
  businessId: string,
  expenseId: string | null,
  input: ExpenseInput,
): Promise<ExpenseResult> {
  try {
    await fetchApi(
      `/businesses/${encodeURIComponent(businessId)}/expenses${expenseId ? `/${encodeURIComponent(expenseId)}` : ''}`,
      { method: expenseId ? 'PUT' : 'POST', body: JSON.stringify(input) },
    );
  } catch (error) {
    return failure(error);
  }
  revalidatePath(`/dashboard/${businessId}/expenses`);
  revalidatePath(`/dashboard/${businessId}/analytics`);
  return { ok: true };
}

export async function deleteExpenseAction(businessId: string, expenseId: string): Promise<ExpenseResult> {
  try {
    await fetchApi(
      `/businesses/${encodeURIComponent(businessId)}/expenses/${encodeURIComponent(expenseId)}`,
      { method: 'DELETE' },
    );
  } catch (error) {
    return failure(error);
  }
  revalidatePath(`/dashboard/${businessId}/expenses`);
  revalidatePath(`/dashboard/${businessId}/analytics`);
  return { ok: true };
}
