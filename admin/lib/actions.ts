'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { ApiError, adminApi, login } from './api';
import type { FormState } from './form-state';
import { parseRupees } from './format';
import { PAYMENT_METHODS, PLANS, noContent, paymentSchema, planSummarySchema } from './schemas';
import { endSession, startSession } from './session';

/** Field errors as the form shows them: the first message per field. */
function fieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) fields[issue.path.join('.') || '_'] ??= issue.message;
  return fields;
}

function fromApi(error: unknown): FormState {
  if (error instanceof ApiError) return { message: error.message, fields: error.fields };
  throw error;
}

const reason = z.string().trim().min(3, 'Say why, in a few words').max(500);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date');

/** A calendar day in Pakistan time, at the given wall-clock time, as an ISO instant. */
const pkt = (d: string, time: string) => new Date(`${d}T${time}+05:00`).toISOString();

/* ── session ── */

const credentials = z.object({
  email: z.string().trim().email('Enter your email'),
  password: z.string().min(1, 'Enter your password'),
});

export async function signIn(_prev: FormState, form: FormData): Promise<FormState> {
  const parsed = credentials.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  let session;
  try {
    session = await login(parsed.data.email, parsed.data.password);
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return { message: 'Wrong email or password.' };
    if (error instanceof ApiError && error.status === 429) return { message: 'Too many attempts. Wait a few minutes.' };
    return fromApi(error);
  }
  // Same answer as a wrong password would leak nothing more, but an owner who
  // found this page deserves a clear reason rather than a mystery.
  if (session.role !== 'admin') return { message: 'This account cannot use the admin panel.' };
  await startSession(session.token);
  redirect('/');
}

export async function signOut(): Promise<void> {
  await endSession();
  redirect('/login');
}

/* ── plans ── */

const planForm = z
  .object({
    plan: z.enum(PLANS),
    trial: z.enum(['keep', 'end', 'extend']),
    trialDays: z.coerce.number().int().min(1, 'At least 1 day').max(90, 'At most 90 days').optional(),
    reason,
  })
  .refine((v) => v.trial !== 'extend' || v.trialDays !== undefined, { message: 'How many days?', path: ['trialDays'] });

export async function changePlan(businessId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const raw = Object.fromEntries(form);
  const parsed = planForm.safeParse({ ...raw, trialDays: raw.trialDays || undefined });
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const { plan, trial, trialDays, reason: why } = parsed.data;
  const trialEndsAt =
    trial === 'end' ? null : trial === 'extend' ? new Date(Date.now() + trialDays! * 86_400_000).toISOString() : undefined;
  try {
    await adminApi(`/admin/businesses/${encodeURIComponent(businessId)}/plan`, planSummarySchema, {
      method: 'PUT',
      body: { plan, reason: why, ...(trialEndsAt !== undefined && { trialEndsAt }) },
    });
  } catch (error) {
    return fromApi(error);
  }
  revalidatePath(`/businesses/${businessId}`);
  return { ok: true, message: 'Plan updated.' };
}

/* ── payments ── */

const paymentForm = z
  .object({
    kind: z.enum(['payment', 'refund']),
    amount: z.string().transform((v, ctx) => {
      const paisa = parseRupees(v);
      if (paisa === null || paisa <= 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter an amount in rupees, like 3999' });
        return z.NEVER;
      }
      return paisa;
    }),
    method: z.enum(PAYMENT_METHODS),
    transactionId: z.string().trim().min(3, 'Enter the bank or wallet reference').max(100),
    receivedOn: day,
    periodStart: day,
    periodEnd: day,
    note: z.string().trim().max(500).optional(),
  })
  .refine((v) => v.periodEnd >= v.periodStart, { message: 'The period must end after it starts', path: ['periodEnd'] });

export async function recordPayment(businessId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const parsed = paymentForm.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  const p = parsed.data;
  try {
    await adminApi(`/admin/businesses/${encodeURIComponent(businessId)}/payments`, paymentSchema, {
      method: 'POST',
      body: {
        amountMinor: p.kind === 'refund' ? -p.amount : p.amount,
        method: p.method,
        transactionId: p.transactionId,
        receivedAt: pkt(p.receivedOn, '12:00:00'),
        periodStart: pkt(p.periodStart, '00:00:00'),
        periodEnd: pkt(p.periodEnd, '23:59:59'),
        ...(p.note && { note: p.note }),
      },
    });
  } catch (error) {
    return fromApi(error);
  }
  revalidatePath(`/businesses/${businessId}`);
  revalidatePath('/payments');
  return { ok: true, message: p.kind === 'refund' ? 'Refund recorded.' : 'Payment recorded.' };
}

/* ── moderation ── */

export async function setListing(
  businessId: string,
  removed: boolean,
  _prev: FormState,
  form: FormData,
): Promise<FormState> {
  const parsed = z.object({ reason }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  try {
    await adminApi(`/admin/businesses/${encodeURIComponent(businessId)}/listing`, noContent, {
      method: 'PUT',
      body: { removed, reason: parsed.data.reason },
    });
  } catch (error) {
    return fromApi(error);
  }
  revalidatePath(`/businesses/${businessId}`);
  return { ok: true, message: removed ? 'Listing removed.' : 'Listing restored. The owner can publish again.' };
}

export async function hideReview(reviewId: string, _prev: FormState, form: FormData): Promise<FormState> {
  const parsed = z.object({ reason }).safeParse(Object.fromEntries(form));
  if (!parsed.success) return { fields: fieldErrors(parsed.error) };
  try {
    await adminApi(`/admin/reviews/${encodeURIComponent(reviewId)}/hide`, noContent, {
      method: 'POST',
      body: { reason: parsed.data.reason },
    });
  } catch (error) {
    return fromApi(error);
  }
  revalidatePath('/reviews');
  return { ok: true, message: 'Review hidden.' };
}
