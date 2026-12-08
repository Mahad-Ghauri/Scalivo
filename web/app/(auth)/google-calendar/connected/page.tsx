import type { Metadata } from 'next';
import Link from 'next/link';
import { GrainOverlay } from '@/components/GrainOverlay';
import { SiteHeader } from '@/components/SiteHeader';

/**
 * Where Google Calendar sends the owner after the consent screen
 * (backend/src/google/routes.ts redirects here). The owner may have started from
 * the phone app or the web dashboard, so the page only says what happened and
 * where to go next; the URL carries nothing but an outcome word.
 */

export const metadata: Metadata = {
  title: 'Google Calendar',
  robots: { index: false, follow: false },
};

const OUTCOMES = {
  connected: {
    title: 'Google Calendar connected',
    body: 'Go back to the Scalivo app (or your dashboard settings) and choose which calendar belongs to whom. You can close this tab.',
  },
  denied: {
    title: 'Not connected',
    body: 'Google Calendar was not connected because access was not allowed. You can try again from Scalivo settings.',
  },
  scope: {
    title: 'Not connected',
    body: 'Scalivo needs both permissions Google asks for — to see your calendars and to manage their events. Try again and leave both ticked.',
  },
  expired: {
    title: 'That link expired',
    body: 'Connecting has to finish within ten minutes. Start again from Scalivo settings.',
  },
  unavailable: {
    title: 'Not available yet',
    body: 'Google Calendar sync is not set up on this server yet.',
  },
  error: {
    title: 'Something went wrong',
    body: 'Google Calendar could not be connected. Try again from Scalivo settings in a minute.',
  },
} as const;

type Outcome = keyof typeof OUTCOMES;

export default async function GoogleCalendarConnectedPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string | string[] }>;
}) {
  const { result } = await searchParams;
  const key: Outcome = typeof result === 'string' && result in OUTCOMES ? (result as Outcome) : 'error';
  const outcome = OUTCOMES[key];

  return (
    <div className="min-h-screen bg-white hero-wash">
      <GrainOverlay />
      <SiteHeader transparent />
      <main className="flex min-h-[calc(100vh-80px)] items-center justify-center px-5 py-12">
        <div className="relative z-10 w-full max-w-[440px] rounded-3xl border border-line bg-white p-8 text-center shadow-sm md:p-10">
          <img src="/brand/scalivo-logo.svg" alt="" width={64} height={64} className="mx-auto mb-5" />
          <h1 className="text-[28px] font-bold leading-tight tracking-[-0.03em] text-ink">{outcome.title}</h1>
          <p aria-live="polite" className="mt-4 text-[15px] text-muted">
            {outcome.body}
          </p>
          <Link
            href="/dashboard"
            className="mt-8 inline-flex h-12 items-center justify-center rounded-full bg-ink px-6 text-[16px] font-semibold text-white hover:bg-black/80"
          >
            Open the dashboard
          </Link>
        </div>
      </main>
    </div>
  );
}
