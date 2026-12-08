import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getCurrentUser, type AuthenticatedBusiness } from '@/lib/auth/user';
import { fetchApi } from '@/lib/api-client';
import type { InboxPage } from '@/lib/inbox';
import { InboxList } from '@/components/dashboard/inbox/InboxList';

/**
 * Every notification Scalivo sent this owner, for 90 days: the record behind
 * the push, which is gone once swiped away and never arrives at all without a
 * phone. Reached from the bell in the header.
 */
export default async function NotificationsPage({
  params,
  searchParams,
}: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { businessId } = await params;
  const unreadOnly = (await searchParams).filter === 'unread';

  const session = await getCurrentUser();
  const business = session?.businesses.find((b: AuthenticatedBusiness) => b.id === businessId);
  if (!business) notFound();

  const page = await fetchApi<InboxPage>(`/businesses/${businessId}/notifications`, {
    params: { unread: unreadOnly ? 'true' : undefined },
    cache: 'no-store',
  }).catch(() => null);

  const base = `/dashboard/${businessId}/notifications`;
  const pill = (active: boolean) =>
    `inline-flex h-9 items-center rounded-full px-4 text-[14px] font-semibold ${
      active ? 'bg-ink text-white' : 'border border-line text-ink hover:bg-surface'
    }`;

  return (
    <div className="mx-auto max-w-3xl space-y-6 py-2">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink lowercase font-display">notifications</h1>
        <p className="mt-1 text-[15px] text-muted">
          Everything Scalivo told you about bookings, customers, reviews, WhatsApp and your account, for the last 90 days.
        </p>
      </div>

      <div className="flex gap-2">
        <Link href={base} className={pill(!unreadOnly)}>
          All
        </Link>
        <Link href={`${base}?filter=unread`} className={pill(unreadOnly)}>
          Unread
        </Link>
      </div>

      {page ? (
        <InboxList
          // Keyed so switching the filter starts from the server's fresh page.
          key={unreadOnly ? 'unread' : 'all'}
          businessId={businessId}
          timezone={business.timezone}
          initial={page}
          unreadOnly={unreadOnly}
        />
      ) : (
        <p className="py-12 text-center text-muted">Could not load your notifications. Please try refreshing.</p>
      )}
    </div>
  );
}
