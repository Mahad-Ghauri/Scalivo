import type { Metadata } from 'next';
import Link from 'next/link';

import { GrainOverlay } from '@/components/GrainOverlay';
import { ArrowRight, ChatIcon } from '@/components/Icons';
import { SiteHeader } from '@/components/SiteHeader';

/**
 * The one door from the marketplace to either side of the product.
 *
 * Owners get the dashboard sign-in. Customers have no password account: their
 * private /me link arrives in every WhatsApp booking confirmation, so their card
 * explains that instead of pretending there is a login.
 */
export const metadata: Metadata = {
  title: 'Sign in',
  robots: { index: false, follow: true },
};

const card =
  'group flex flex-col rounded-3xl border border-line bg-white p-7 text-left shadow-sm transition-colors hover:border-ink md:p-8';

export default function SignInChooserPage() {
  return (
    <div className="hero-wash min-h-screen bg-white">
      <GrainOverlay />
      <SiteHeader transparent />

      <main className="relative z-10 mx-auto max-w-[920px] px-5 py-12 md:py-20">
        <h1 className="text-center text-[32px] font-bold leading-tight tracking-[-0.03em] md:text-[44px]">
          How are you using Scalivo?
        </h1>

        <div className="mt-10 grid gap-5 md:grid-cols-2">
          <Link href="/login" className={card}>
            <span className="text-[14px] font-semibold text-brand">For businesses</span>
            <span className="mt-2 text-[24px] font-bold tracking-[-0.02em]">I run a business</span>
            <span className="mt-3 flex-1 text-[15px] text-muted">
              Sign in to your dashboard to manage bookings, customers, staff and your WhatsApp line.
            </span>
            <span className="mt-6 inline-flex items-center gap-2 text-[15px] font-semibold group-hover:underline">
              Business sign in <ArrowRight />
            </span>
            <span className="mt-3 text-[14px] text-muted">
              New here?{' '}
              <span className="font-semibold text-ink">Create a business account</span> from the sign-in page.
            </span>
          </Link>

          <div className={card.replace(' hover:border-ink', '')}>
            <span className="text-[14px] font-semibold text-brand">For customers</span>
            <span className="mt-2 text-[24px] font-bold tracking-[-0.02em]">I booked an appointment</span>
            <span className="mt-3 flex-1 text-[15px] text-muted">
              You don&apos;t need an account. Every booking confirmation on WhatsApp includes a private link to your
              appointments, where you can reschedule, cancel or book again. Lost it? Message the business on WhatsApp.
            </span>
            <Link
              href="/search"
              className="mt-6 inline-flex items-center gap-2 text-[15px] font-semibold hover:underline"
            >
              Find a place to book <ChatIcon />
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
