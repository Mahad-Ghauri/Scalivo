import type { Metadata } from 'next';
import Link from 'next/link';
import { HideReviewForm } from '@/components/hide-review-form';
import { Badge, Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { adminApi } from '@/lib/api';
import { date } from '@/lib/format';
import { listHref, pageParam } from '@/lib/links';
import { REVIEW_FILTERS, type ReviewFilter, reviewListSchema } from '@/lib/schemas';

export const metadata: Metadata = { title: 'Reviews' };

const FILTER_LABELS: Record<ReviewFilter, string> = { low: 'Low ratings', all: 'All', hidden: 'Hidden by admin' };

export default async function ReviewsPage({ searchParams }: { searchParams: Promise<{ filter?: string; page?: string }> }) {
  const search = await searchParams;
  const filter: ReviewFilter = REVIEW_FILTERS.includes(search.filter as ReviewFilter) ? (search.filter as ReviewFilter) : 'low';
  const page = pageParam(search.page);
  const data = await adminApi(`/admin/reviews?filter=${filter}&page=${page}`, reviewListSchema);

  return (
    <>
      <PageHeader
        title="Reviews"
        description="Hide a review only if it is abusive, fake (no real visit) or contains personal data. A bad but honest review stays."
      />
      <nav aria-label="Review filter" className="mb-4 flex gap-2">
        {REVIEW_FILTERS.map((f) => (
          <Link
            key={f}
            href={listHref('/reviews', { filter: f === 'low' ? undefined : f })}
            aria-current={f === filter ? 'page' : undefined}
            className={`rounded-full px-3 py-1.5 text-sm ${f === filter ? 'bg-forest text-white' : 'border border-line bg-white'}`}
          >
            {FILTER_LABELS[f]}
          </Link>
        ))}
      </nav>
      <div className="space-y-4">
        {data.reviews.length === 0 && (
          <Card>
            <Empty>Nothing here.</Empty>
          </Card>
        )}
        {data.reviews.map((r) => (
          <Card key={r.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="font-medium">
                  <span aria-label={`${r.rating} out of 5`} className="text-mustard">
                    {'★'.repeat(r.rating)}
                    <span className="text-line">{'★'.repeat(5 - r.rating)}</span>
                  </span>{' '}
                  {r.authorName}
                  {r.serviceName && <span className="text-slate"> · {r.serviceName}</span>}
                </p>
                <p className="text-xs text-slate">
                  <Link href={`/businesses/${r.businessId}`} className="text-teal hover:underline">
                    {r.businessName ?? 'Deleted business'}
                  </Link>{' '}
                  · {date(r.createdAt)}
                </p>
              </div>
              {r.hiddenByAdmin ? <Badge tone="bad">Hidden: {r.hiddenByAdmin.reason}</Badge> : r.published ? <Badge tone="good">Public</Badge> : <Badge>Private</Badge>}
            </div>
            {r.comment && <p className="mt-3 whitespace-pre-line text-sm">{r.comment}</p>}
            {!r.hiddenByAdmin && <HideReviewForm reviewId={r.id} />}
          </Card>
        ))}
      </div>
      <Pagination
        page={data.page}
        pageSize={data.pageSize}
        total={data.total}
        href={(p) => listHref('/reviews', { filter: filter === 'low' ? undefined : filter, page: p })}
      />
    </>
  );
}
