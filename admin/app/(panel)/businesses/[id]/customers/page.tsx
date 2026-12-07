import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { MergeForm } from '@/components/merge-form';
import { Card, Empty, PageHeader, Pagination } from '@/components/ui';
import { ApiError, adminApi } from '@/lib/api';
import { listHref, pageParam } from '@/lib/links';
import { customerListSchema } from '@/lib/schemas';

export const metadata: Metadata = { title: 'Customers' };

export default async function CustomersPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const { id } = await params;
  const search = await searchParams;
  const q = search.q?.trim().slice(0, 100) ?? '';
  const page = pageParam(search.page);
  const path = `/businesses/${id}/customers`;

  let data;
  try {
    data = await adminApi(listHref(`/admin/businesses/${encodeURIComponent(id)}/clients`, { q, page }), customerListSchema);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href={`/businesses/${id}`} className="text-teal hover:underline">
          ← Business
        </Link>
      </p>
      <PageHeader
        title="Merge duplicate customers"
        description="Search for the person, tick the record to keep and the duplicate. Bookings, reviews, notes and opt-outs move to the kept record; the duplicate’s profile is deleted. This cannot be undone."
      />
      <form className="mb-4 flex gap-2" role="search">
        <label htmlFor="q" className="sr-only">
          Search customers
        </label>
        <input
          id="q"
          name="q"
          defaultValue={q}
          placeholder="Name or phone digits"
          className="w-72 rounded-lg border border-line bg-white px-3 py-2 text-sm"
        />
        <button type="submit" className="rounded-lg bg-forest px-4 py-2 text-sm font-semibold text-white hover:bg-teal">
          Search
        </button>
      </form>
      <Card>
        {data.clients.length === 0 ? (
          <Empty>{q ? 'No customers match.' : 'This business has no customers yet.'}</Empty>
        ) : (
          <MergeForm businessId={id} customers={data.clients} />
        )}
        <Pagination page={data.page} pageSize={data.pageSize} total={data.total} href={(p) => listHref(path, { q, page: p })} />
      </Card>
    </>
  );
}
