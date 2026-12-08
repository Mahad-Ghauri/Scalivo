import Link from 'next/link';
import { EXPENSE_CATEGORY_LABELS, type ProfitReport } from '@scalivo/shared';
import { formatPrice } from '@/lib/format';
import { monthLabel, shiftMonth, signedPrice } from '@/lib/expenses';

/**
 * Revenue − expenses for one month, with the months before it.
 *
 * Revenue is the analytics report's own (completed appointments), so this and
 * the revenue card above it never disagree about the same month. The month
 * moves with `?profit=YYYY-MM`, independently of the range chips.
 */
export function ProfitSection({
  businessId,
  report,
  rangeKey,
}: {
  businessId: string;
  report: ProfitReport;
  rangeKey: string;
}) {
  const base = `/dashboard/${businessId}/analytics?range=${rangeKey}&profit=`;
  const largest = Math.max(1, ...report.trend.map((m) => Math.abs(m.profitMinor)));
  const loss = report.profitMinor < 0;

  return (
    <section className="rounded-xl border border-line bg-white p-6 shadow-sm" aria-labelledby="profit-heading">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="profit-heading" className="text-sm font-medium text-muted">
          Profit
        </h2>
        <div className="ml-auto flex items-center gap-2 text-[14px]">
          <Link href={`${base}${shiftMonth(report.month, -1)}`} aria-label="Previous month" className="px-2 text-muted hover:text-ink">
            ‹
          </Link>
          <span className="min-w-32 text-center font-medium text-ink">{monthLabel(report.month)}</span>
          <Link href={`${base}${shiftMonth(report.month, 1)}`} aria-label="Next month" className="px-2 text-muted hover:text-ink">
            ›
          </Link>
        </div>
      </div>

      <div className="mt-4 grid gap-6 lg:grid-cols-[1fr_1fr_1.4fr]">
        <div>
          <p className={`text-3xl font-display font-semibold ${loss ? 'text-red-700' : 'text-ink'}`}>
            {signedPrice(report.profitMinor, formatPrice)}
          </p>
          <p className="mt-1 text-xs text-muted">
            {report.marginRate === null
              ? 'No revenue this month yet'
              : `${Math.round(report.marginRate * 100)}% of revenue kept`}
          </p>
          <dl className="mt-4 space-y-1 text-[15px]">
            <div className="flex justify-between">
              <dt className="text-muted">Revenue</dt>
              <dd className="tabular-nums text-ink">{formatPrice(report.revenueMinor)}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted">Expenses</dt>
              <dd className="tabular-nums text-ink">{formatPrice(report.expensesMinor)}</dd>
            </div>
          </dl>
        </div>

        <div>
          <h3 className="text-[13px] text-muted">Where it went</h3>
          {report.byCategory.length === 0 ? (
            <p className="mt-2 text-[15px] text-muted">No expenses recorded for this month.</p>
          ) : (
            <ul className="mt-2 space-y-1 text-[15px]">
              {report.byCategory.map((row) => (
                <li key={row.category} className="flex justify-between">
                  <span className="text-ink">{EXPENSE_CATEGORY_LABELS[row.category]}</span>
                  <span className="tabular-nums text-ink">{formatPrice(row.amountMinor)}</span>
                </li>
              ))}
            </ul>
          )}
          <Link
            href={`/dashboard/${businessId}/expenses?month=${report.month}`}
            className="mt-3 inline-block text-[14px] text-muted underline underline-offset-2 hover:text-ink"
          >
            Manage expenses
          </Link>
        </div>

        <div>
          <h3 className="text-[13px] text-muted">Last {report.trend.length} months</h3>
          <div
            className="mt-2 flex h-32 items-stretch gap-2"
            role="img"
            aria-label={report.trend
              .map((m) => `${monthLabel(m.month)}: ${signedPrice(m.profitMinor, formatPrice)}`)
              .join(', ')}
          >
            {report.trend.map((m) => {
              const pct = (Math.abs(m.profitMinor) / largest) * 100;
              return (
                <div key={m.month} className="flex flex-1 flex-col items-center" title={`${monthLabel(m.month)}: ${signedPrice(m.profitMinor, formatPrice)}`}>
                  <div className="flex w-full flex-1 items-end justify-center">
                    {m.profitMinor > 0 && <div className="w-3/5 rounded-t bg-emerald-600" style={{ height: `${pct}%` }} />}
                  </div>
                  <div className="h-px w-full bg-line" />
                  <div className="flex w-full flex-1 items-start justify-center">
                    {m.profitMinor < 0 && <div className="w-3/5 rounded-b bg-red-500" style={{ height: `${pct}%` }} />}
                  </div>
                  <span className="mt-1 text-[11px] text-muted">{monthLabel(m.month, true)}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
