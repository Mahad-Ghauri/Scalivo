import Link from 'next/link';
import type { ExpenseList } from '@scalivo/shared';
import { fetchApi } from '@/lib/api-client';
import { formatPrice } from '@/lib/format';
import { MONTH_PATTERN, currentMonth, monthLabel, shiftMonth } from '@/lib/expenses';
import { ExpenseManager } from '@/components/dashboard/ExpenseManager';

/**
 * What the business spends, a month at a time. Monthly costs (rent, salaries)
 * are entered once and counted in every month they run; profit on the
 * analytics page is revenue minus these.
 */
export default async function ExpensesPage({
  params,
  searchParams,
}: {
  params: Promise<{ businessId: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const { businessId } = await params;
  const query = await searchParams;
  const requestedMonth = typeof query.month === 'string' ? query.month : undefined;
  const requestedPage = typeof query.page === 'string' ? Number(query.page) : 1;
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;

  let timezone = 'Asia/Karachi';
  let month = requestedMonth && MONTH_PATTERN.test(requestedMonth) ? requestedMonth : '';
  let list: ExpenseList | null = null;
  try {
    const business = await fetchApi<{ timezone: string }>(`/businesses/${businessId}`);
    timezone = business.timezone;
    month ||= currentMonth(timezone);
    list = await fetchApi<ExpenseList>(`/businesses/${businessId}/expenses`, {
      params: { month, page: String(page) },
    });
  } catch {
    list = null;
  }
  month ||= currentMonth(timezone);

  const base = `/dashboard/${businessId}/expenses`;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: timezone }).format(new Date());
  const pages = list ? Math.max(1, Math.ceil(list.total / list.pageSize)) : 1;

  return (
    <div className="space-y-6 py-2">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink lowercase font-display">expenses</h1>
        <p className="mt-1 text-[15px] text-muted">
          Rent, salaries, products and bills. Monthly costs are added once and count in every month
          they run. Profit on the analytics page is revenue minus these.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Link
          href={`${base}?month=${shiftMonth(month, -1)}`}
          aria-label="Previous month"
          className="rounded-full border border-line bg-white px-3 py-1.5 text-[14px] text-muted hover:text-ink"
        >
          ‹
        </Link>
        <h2 className="min-w-40 text-center text-[17px] font-semibold text-ink">{monthLabel(month)}</h2>
        <Link
          href={`${base}?month=${shiftMonth(month, 1)}`}
          aria-label="Next month"
          className="rounded-full border border-line bg-white px-3 py-1.5 text-[14px] text-muted hover:text-ink"
        >
          ›
        </Link>
        <a
          href={`/api/business/${encodeURIComponent(businessId)}/expenses-export?month=${month}`}
          className="ml-auto rounded-full border border-line bg-white px-3.5 py-1.5 text-[14px] font-medium text-muted hover:text-ink"
        >
          Download CSV
        </a>
      </div>

      {list === null ? (
        <div className="rounded-2xl border border-red-100 bg-red-50 p-12 text-center shadow-sm">
          <h2 className="text-lg font-semibold text-red-900">Failed to load expenses</h2>
          <p className="mt-2 text-sm font-medium text-red-700">Please try refreshing.</p>
        </div>
      ) : (
        <>
          <ExpenseManager
            businessId={businessId}
            month={month}
            today={today}
            totalLabel={formatPrice(list.totalMinor ?? 0)}
            expenses={list.expenses}
          />
          {pages > 1 && (
            <nav aria-label="Pages" className="flex justify-center gap-2 text-[14px]">
              {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
                <Link
                  key={n}
                  href={`${base}?month=${month}&page=${n}`}
                  aria-current={n === list.page ? 'page' : undefined}
                  className={`rounded-full border px-3 py-1 ${
                    n === list.page ? 'border-ink bg-ink text-white' : 'border-line bg-white text-muted'
                  }`}
                >
                  {n}
                </Link>
              ))}
            </nav>
          )}
        </>
      )}
    </div>
  );
}
