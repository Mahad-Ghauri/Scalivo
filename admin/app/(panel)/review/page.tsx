import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { Card, Empty, PageHeader, Table, Td } from '@/components/ui';
import { adminApi } from '@/lib/api';
import { date, dateTime, planLabel } from '@/lib/format';
import { listHref } from '@/lib/links';
import { REVIEW_DAYS, weeklyReviewSchema } from '@/lib/schemas';

export const metadata: Metadata = { title: 'Weekly review' };

function BusinessLink({ id, name }: { id: string; name: string | null }) {
  if (name === null) return <span className="text-slate">Deleted business</span>;
  return (
    <Link href={`/businesses/${id}`} className="font-medium text-teal hover:underline">
      {name}
    </Link>
  );
}

function Section({ title, hint, empty, children }: { title: string; hint: string; empty: string | null; children: ReactNode }) {
  return (
    <Card title={title}>
      <p className="-mt-2 mb-4 text-sm text-slate">{hint}</p>
      {empty ? <Empty>{empty}</Empty> : children}
    </Card>
  );
}

export default async function WeeklyReviewPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const requested = Number((await searchParams).days);
  const days = REVIEW_DAYS.find((d) => d === requested) ?? 7;
  const r = await adminApi(`/admin/review?days=${days}`, weeklyReviewSchema);

  return (
    <>
      <PageHeader title="Weekly review" description={`What went wrong or stood out since ${date(r.since)}.`} />
      <nav aria-label="Period" className="mb-5 flex gap-2">
        {REVIEW_DAYS.map((d) => (
          <Link
            key={d}
            href={listHref('/review', { days: d === 7 ? undefined : d })}
            aria-current={d === days ? 'page' : undefined}
            className={`rounded-full px-3 py-1.5 text-sm ${d === days ? 'bg-forest text-white' : 'border border-line bg-white'}`}
          >
            {d} days
          </Link>
        ))}
      </nav>

      <div className="grid gap-5">
        <Section
          title="Failed messages"
          hint="Messages WhatsApp would not deliver. Many for one business usually means its session or number has a problem."
          empty={r.failedMessages.length === 0 ? 'No failed messages.' : null}
        >
          <Table head={['Business', 'Failed', 'Last error', 'Last failure']}>
            {r.failedMessages.map((f) => (
              <tr key={f.businessId}>
                <Td>
                  <BusinessLink id={f.businessId} name={f.businessName} />
                </Td>
                <Td>{f.count}</Td>
                <Td className="max-w-md break-words text-xs text-slate">{f.lastError ?? '—'}</Td>
                <Td>{dateTime(f.lastAt)}</Td>
              </tr>
            ))}
          </Table>
        </Section>

        <Section
          title="Unconfirmed bookings"
          hint="Customers who did not confirm a reminder, or never received one, and how many of those became no-shows."
          empty={r.unconfirmedBookings.length === 0 ? 'Every reminded customer confirmed.' : null}
        >
          <Table head={['Business', 'Unconfirmed', 'Undelivered', 'No-shows']}>
            {r.unconfirmedBookings.map((u) => (
              <tr key={u.businessId}>
                <Td>
                  <BusinessLink id={u.businessId} name={u.businessName} />
                </Td>
                <Td>{u.unconfirmed}</Td>
                <Td>{u.undelivered}</Td>
                <Td>{u.noShows}</Td>
              </tr>
            ))}
          </Table>
        </Section>

        <Section
          title="Over the booking allowance"
          hint="Not a problem: nothing is blocked. These are sales leads for Pro."
          empty={r.overAllowance.length === 0 ? 'No business is over its allowance this month.' : null}
        >
          <Table head={['Business', 'Plan', 'Bookings', 'Allowance', 'Month']}>
            {r.overAllowance.map((o) => (
              <tr key={o.businessId}>
                <Td>
                  <BusinessLink id={o.businessId} name={o.businessName} />
                </Td>
                <Td>{planLabel(o.plan)}</Td>
                <Td>{o.bookings}</Td>
                <Td>{o.allowance}</Td>
                <Td>{o.month}</Td>
              </tr>
            ))}
          </Table>
        </Section>

        <Section
          title="Grace period over"
          hint="Unpaid for more than 7 days after the paid period ended. Move each to Growth from its business page and tell the owner."
          empty={r.graceEnded.length === 0 ? 'Nobody is past their grace period.' : null}
        >
          <Table head={['Business', 'Plan', 'Paid until']}>
            {r.graceEnded.map((g) => (
              <tr key={g.businessId}>
                <Td>
                  <BusinessLink id={g.businessId} name={g.businessName} />
                </Td>
                <Td>{planLabel(g.plan)}</Td>
                <Td>{date(g.paidUntil)}</Td>
              </tr>
            ))}
          </Table>
        </Section>
      </div>
    </>
  );
}
