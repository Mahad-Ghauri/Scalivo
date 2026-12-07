'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { BAD, INPUT, OK } from '@/components/FormField';
import { GrainOverlay } from '@/components/GrainOverlay';
import { PasswordInput } from '@/components/PasswordInput';
import { SiteHeader } from '@/components/SiteHeader';
import { API_BASE } from '@/lib/site';

/**
 * Where a one-time password link from Scalivo support lands
 * (backend/src/auth/passwords.ts). The token is in the fragment, which never
 * reaches a server, so it is read here and posted straight to the API; it is
 * then dropped from the address bar so it does not linger in history.
 */

type State =
  | { step: 'loading' }
  | { step: 'missing' }
  | { step: 'form'; token: string; error?: string | undefined; fieldError?: string | undefined; pending?: boolean }
  | { step: 'done' };

const MIN_LENGTH = 8;

export default function ResetPasswordPage() {
  const [state, setState] = useState<State>({ step: 'loading' });

  useEffect(() => {
    const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
    if (token) window.history.replaceState(null, '', window.location.pathname);
    setState(token ? { step: 'form', token } : { step: 'missing' });
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.step !== 'form') return;
    const password = String(new FormData(event.currentTarget).get('password') ?? '');
    if (password.length < MIN_LENGTH) {
      setState({ ...state, fieldError: `Use at least ${MIN_LENGTH} characters.`, error: undefined });
      return;
    }
    setState({ ...state, pending: true, error: undefined, fieldError: undefined });
    try {
      const res = await fetch(`${API_BASE}/public/password-reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: state.token, password }),
      });
      if (res.ok) return setState({ step: 'done' });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setState({
        ...state,
        pending: false,
        error:
          res.status === 429
            ? 'Too many attempts. Wait a few minutes and try again.'
            : res.status === 410 && body.error
              ? body.error
              : 'This link is not valid. Ask Scalivo support for a new one.',
      });
    } catch {
      setState({ ...state, pending: false, error: 'Could not reach Scalivo. Check your connection and try again.' });
    }
  }

  return (
    <div className="min-h-screen bg-white hero-wash">
      <GrainOverlay />
      <SiteHeader transparent />
      <main className="flex min-h-[calc(100vh-80px)] items-center justify-center px-5 py-12">
        <div className="relative z-10 w-full max-w-[440px] rounded-3xl border border-line bg-white p-8 shadow-sm md:p-10">
          <div className="mb-8 text-center">
            <img src="/brand/scalivo-logo.svg" alt="" width={64} height={64} className="mx-auto mb-5" />
            <h1 className="text-[32px] font-bold leading-none tracking-[-0.03em] text-ink">
              {state.step === 'done' ? 'Password set' : 'Set a new password'}
            </h1>
          </div>

          {state.step === 'loading' && <p className="text-center text-muted">Loading…</p>}

          {state.step === 'missing' && (
            <p className="text-center text-[15px] text-muted">
              This page needs the link Scalivo support sent you. Open it straight from WhatsApp, or ask for a new one.
            </p>
          )}

          {state.step === 'done' && (
            <div aria-live="polite" className="space-y-6 text-center">
              <p className="text-[15px] text-muted">
                You have been signed out on every device. Sign in again in the Scalivo app with your new password.
              </p>
              <Link
                href="/login"
                className="inline-flex h-12 items-center justify-center rounded-full bg-ink px-6 text-[16px] font-semibold text-white hover:bg-black/80"
              >
                Sign in
              </Link>
            </div>
          )}

          {state.step === 'form' && (
            <form onSubmit={submit} noValidate className="space-y-5">
              <div>
                <label htmlFor="password" className="block text-[14px] font-semibold text-ink">
                  New password
                </label>
                <PasswordInput
                  id="password"
                  name="password"
                  autoComplete="new-password"
                  required
                  minLength={MIN_LENGTH}
                  aria-invalid={state.fieldError ? true : undefined}
                  aria-describedby="password-help"
                  className={`${INPUT} ${state.fieldError ? BAD : OK}`}
                />
                <p id="password-help" className={`mt-2 text-[13px] ${state.fieldError ? 'text-red-700' : 'text-muted'}`}>
                  {state.fieldError ?? `At least ${MIN_LENGTH} characters. This link works once.`}
                </p>
              </div>

              {state.error && (
                <div role="alert" className="rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-[14px] font-medium text-red-700">
                  {state.error}
                </div>
              )}

              <button
                type="submit"
                disabled={state.pending}
                className="w-full inline-flex h-12 items-center justify-center rounded-full bg-ink px-6 text-[16px] font-semibold text-white transition-colors hover:bg-black/80 disabled:opacity-50"
              >
                {state.pending ? 'Saving…' : 'Set password'}
              </button>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
