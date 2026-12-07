import { PLANS, type PlanFeature, type PlanSummary } from '@scalivo/shared';
import { formatPrice } from '@/lib/format';

/**
 * The owner's plan, what it includes, and how much of this month is used.
 *
 * Billing is manual for now, so "upgrade" opens an email to us rather than a
 * checkout. The numbers come from the API (GET /businesses/:id/plan), which reads
 * the same shared table the backend enforces.
 */

const FEATURE_LABEL: Record<PlanFeature, string> = {
  sequences: 'Several treatments in one visit',
  deposits: 'Deposits',
  dailyBriefing: 'Daily morning briefing',
  calendarFeed: 'Live calendar feed (Google / Apple)',
  auditReport: 'PDF activity report',
  boost: 'Marketplace boost',
  multiBranch: 'Extra branches',
};

function daysLeft(iso: string): number {
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000));
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number | null }) {
  const ratio = limit ? Math.min(1, used / limit) : 0;
  const over = limit !== null && used > limit;
  return (
    <div>
      <div className="flex justify-between text-[14px]">
        <span className="text-muted">{label}</span>
        <span className={over ? 'font-semibold text-red-700' : 'font-medium text-ink'}>
          {used.toLocaleString('en-US')}
          {limit === null ? ' (unlimited)' : ` / ${limit.toLocaleString('en-US')}`}
        </span>
      </div>
      {limit !== null ? (
        <div
          className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface"
          role="meter"
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={limit}
          aria-valuenow={used}
        >
          <div
            className={`h-full rounded-full ${over ? 'bg-red-600' : ratio > 0.8 ? 'bg-amber-500' : 'bg-brand'}`}
            style={{ width: `${Math.round(ratio * 100)}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}

export function PlanCard({ businessName, summary }: { businessName: string; summary: PlanSummary }) {
  const { limits, usage } = summary;
  const onPro = summary.effectivePlan === 'pro';
  const payingFor = summary.plan ? PLANS[summary.plan].name : null;
  const upgrade = `mailto:hello@scalivo.app?subject=${encodeURIComponent(`Upgrade ${businessName} to Pro`)}`;
  const features = Object.keys(FEATURE_LABEL) as PlanFeature[];

  return (
    <section aria-labelledby="plan-heading" className="rounded-xl border border-line bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 id="plan-heading" className="text-[16px] font-semibold text-ink">
            Plan: {limits.name}
            {summary.trialActive ? ' (trial)' : ''}
          </h2>
          <p className="mt-0.5 text-[14px] text-muted">
            {summary.trialActive && summary.trialEndsAt
              ? `You're trying every Pro feature. ${daysLeft(summary.trialEndsAt)} days left, then ${payingFor ?? 'your plan'} at ${formatPrice(PLANS[summary.plan ?? 'growth'].priceMonthlyMinor)}/month.`
              : summary.plan === null
                ? 'Your account was set up before plans, so it keeps every feature.'
                : `${formatPrice(limits.priceMonthlyMinor)}/month, or ${formatPrice(limits.priceYearlyMonthlyMinor)}/month billed yearly.`}
          </p>
        </div>
        {!onPro || summary.trialActive ? (
          <a
            href={upgrade}
            className="inline-flex h-10 items-center rounded-full bg-ink px-5 text-[14px] font-semibold text-white hover:bg-black/80"
          >
            {summary.trialActive ? 'Keep Pro' : 'Upgrade to Pro'}
          </a>
        ) : null}
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-3">
        <Meter label="Bookings this month" used={usage.bookings} limit={limits.monthlyBookings} />
        <Meter label="Campaign messages" used={usage.campaignMessages} limit={limits.monthlyCampaignMessages} />
        <Meter label="Active staff" used={usage.activeStaff} limit={limits.maxStaff} />
      </div>

      {summary.overBookingAllowance ? (
        <p className="mt-4 rounded-lg bg-amber-50 px-4 py-3 text-[14px] text-amber-900">
          You&apos;ve passed this month&apos;s booking allowance. Customers can still book as normal; Pro has no limit.
        </p>
      ) : null}

      <ul className="mt-5 grid gap-x-6 gap-y-1.5 text-[14px] sm:grid-cols-2">
        {features.map((feature) => {
          const on = limits.features[feature];
          return (
            <li key={feature} className={on ? 'text-ink' : 'text-muted'}>
              <span aria-hidden className="mr-2">
                {on ? '✓' : '·'}
              </span>
              {FEATURE_LABEL[feature]}
              {on ? '' : ' (Pro)'}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
