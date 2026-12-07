import Link from 'next/link';
import { PageHeader } from '@/components/ui';
import { adminApi } from '@/lib/api';
import { overviewSchema } from '@/lib/schemas';

export default async function OverviewPage() {
  const o = await adminApi('/admin/overview', overviewSchema);
  const tiles = [
    { label: 'WhatsApp not ready', value: o.whatsappDown, href: '/businesses?filter=whatsapp_down', urgent: o.whatsappDown > 0 },
    { label: 'Payment overdue', value: o.overdue, href: '/businesses?filter=overdue', urgent: o.overdue > 0 },
    { label: 'In grace period', value: o.inGrace, href: '/businesses?filter=in_grace', urgent: o.inGrace > 0 },
    { label: 'Renewals due in 5 days', value: o.renewalsDue, href: '/businesses?filter=renewal_due', urgent: false },
    { label: 'Trials ending this week', value: o.trialsEnding, href: '/businesses?filter=trial_ending', urgent: false },
    { label: 'Low ratings this week', value: o.lowReviewsThisWeek, href: '/reviews', urgent: false },
    { label: 'Businesses', value: o.businesses, href: '/businesses', urgent: false },
  ];
  return (
    <>
      <PageHeader title="Overview" description="What needs attention today. Start with anything in red." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {tiles.map((t) => (
          <Link
            key={t.label}
            href={t.href}
            className="rounded-2xl border border-line bg-white p-5 shadow-sm transition hover:border-teal"
          >
            <p className="text-sm text-slate">{t.label}</p>
            <p className={`mt-1 text-3xl font-semibold ${t.urgent ? 'text-bad' : ''}`}>{t.value}</p>
          </Link>
        ))}
      </div>
    </>
  );
}
