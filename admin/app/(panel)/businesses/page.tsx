import type { Metadata } from 'next';
import Link from 'next/link';
import { Badge, Card, Empty, PageHeader, Pagination, Table, Td } from '@/components/ui';
import { adminApi } from '@/lib/api';
import { FILTER_LABEL, date, planLabel, relativeDays, whatsappTone } from '@/lib/format';
import { listHref, pageParam } from '@/lib/links';
import { BUSINESS_FILTERS, type BusinessFilter, businessListSchema } from '@/lib/schemas';

export const metadata: Metadata = { title: 'Businesses' };

type Search = { q?: string; filter?: string; page?: string };

export default async function BusinessesPage({ searchParams }: { searchParams: Promise<Search> }) {
  const search = await searchParams;
  const filter: BusinessFilter = BUSINESS_FILTERS.includes(search.filter as BusinessFilter)
    ? (search.filter as BusinessFilter)
    : 'all';
  const q = search.q?.trim() ?? '';
  const page = pageParam(search.page);
  const params = new URLSearchParams({ filter, page: String(page), ...(q && { q }) });
  const data = await adminApi(`/admin/businesses?${params}`, businessListSchema);

  return (
    <>
      <PageHeader title="Businesses" description="Every business on Scalivo. Open one to change its plan or record a payment." />
      <Card>
        <form className="mb-4 flex flex-wrap gap-3" role="search">
          <input
            name="q"
            defaultValue={q}
            placeholder="Search name, slug or city"
            aria-label="Search businesses"
            className="min-w-56 flex-1 rounded-lg border border-line px-3 py-2 text-sm"
          />
          <select name="filter" defaultValue={filter} aria-label="Filter" className="rounded-lg border border-line px-3 py-2 text-sm">
            {BUSINESS_FILTERS.map((f) => (
              <option key={f} value={f}>
                {FILTER_LABEL[f]}
              </option>
            ))}
          </select>
          <button type="submit" className="rounded-lg bg-forest px-4 py-2 text-sm font-semibold text-white">
            Apply
          </button>
        </form>
        {data.businesses.length === 0 ? (
          <Empty>No businesses match.</Empty>
        ) : (
          <Table head={['Business', 'Owner', 'Plan', 'Trial ends', 'Paid until', 'WhatsApp', 'Listing']}>
            {data.businesses.map((b) => (
              <tr key={b.id}>
                <Td>
                  <Link href={`/businesses/${b.id}`} className="font-medium text-teal hover:underline">
                    {b.name}
                  </Link>
                  <div className="text-xs text-slate">
                    {b.slug} · {b.city ?? 'No city'}
                  </div>
                </Td>
                <Td>{b.owner?.email ?? <span className="text-slate">None</span>}</Td>
                <Td>{planLabel(b.plan)}</Td>
                <Td>{b.trialEndsAt ? relativeDays(b.trialEndsAt) : '—'}</Td>
                <Td>{date(b.paidUntil)}</Td>
                <Td>
                  <Badge tone={whatsappTone(b.whatsappStatus)}>{b.whatsappStatus.replace('_', ' ')}</Badge>
                </Td>
                <Td>
                  {b.listingRemoved ? (
                    <Badge tone="bad">Removed</Badge>
                  ) : b.published ? (
                    <Badge tone="good">Published</Badge>
                  ) : (
                    <Badge>Hidden</Badge>
                  )}
                </Td>
              </tr>
            ))}
          </Table>
        )}
        <Pagination
          page={data.page}
          pageSize={data.pageSize}
          total={data.total}
          href={(p) => listHref('/businesses', { q, filter, page: p })}
        />
      </Card>
    </>
  );
}
