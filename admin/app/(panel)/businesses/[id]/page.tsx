import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListingForm } from '@/components/listing-form';
import { PaymentForm } from '@/components/payment-form';
import { PlanForm } from '@/components/plan-form';
import { Badge, Card, Empty, PageHeader, Table, Td } from '@/components/ui';
import { ApiError, adminApi } from '@/lib/api';
import { ACTION_LABEL, METHOD_LABEL, date, dateTime, money, planLabel, relativeDays, whatsappTone } from '@/lib/format';
import { businessDetailSchema } from '@/lib/schemas';

export const metadata: Metadata = { title: 'Business' };

async function load(id: string) {
  try {
    return await adminApi(`/admin/businesses/${encodeURIComponent(id)}`, businessDetailSchema);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }
}

export default async function BusinessPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { business: b, plan, payments, actions } = await load(id);

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href="/businesses" className="text-teal hover:underline">
          ← Businesses
        </Link>
      </p>
      <PageHeader title={b.name} description={`${b.slug} · ${b.category} · ${b.city ?? 'No city'}`}>
        <Badge tone={whatsappTone(b.whatsappStatus)}>WhatsApp {b.whatsappStatus.replace('_', ' ')}</Badge>
      </PageHeader>

      <div className="grid gap-5 lg:grid-cols-3">
        <Card title="Account" className="lg:col-span-1">
          <dl className="space-y-2 text-sm">
            <Row label="Owner">{b.owner ? `${b.owner.name ?? ''} ${b.owner.email}`.trim() : 'None'}</Row>
            <Row label="Plan">{planLabel(b.plan)}</Row>
            <Row label="Trial ends">{b.trialEndsAt ? `${date(b.trialEndsAt)} (${relativeDays(b.trialEndsAt)})` : '—'}</Row>
            <Row label="Paid until">{b.paidUntil ? `${date(b.paidUntil)} (${relativeDays(b.paidUntil)})` : 'Never paid'}</Row>
            <Row label="WhatsApp since">{dateTime(b.whatsappSince)}</Row>
            <Row label="Signed up">{date(b.createdAt)}</Row>
            {plan && (
              <Row label={`Usage (${plan.usage.month})`}>
                {plan.usage.bookings} bookings · {plan.usage.activeStaff} staff · {plan.usage.campaignMessages} campaign messages
                {plan.overBookingAllowance && <Badge tone="warn">Over allowance: a Pro lead</Badge>}
              </Row>
            )}
          </dl>
        </Card>

        <Card title="Change plan" className="lg:col-span-2">
          <PlanForm businessId={b.id} currentPlan={plan?.plan ?? b.plan} />
        </Card>

        <Card title="Record a payment or refund" className="lg:col-span-3">
          <p className="mb-4 text-sm text-slate">
            Only after the money has arrived in the Scalivo account. A screenshot from the owner is not proof.
          </p>
          <PaymentForm businessId={b.id} />
        </Card>

        <Card title="Payments" className="lg:col-span-2">
          {payments.length === 0 ? (
            <Empty>No payments recorded.</Empty>
          ) : (
            <Table head={['Received', 'Amount', 'Method', 'Reference', 'Covers']}>
              {payments.map((p) => (
                <tr key={p.id}>
                  <Td>{date(p.receivedAt)}</Td>
                  <Td className={p.amountMinor < 0 ? 'text-bad' : ''}>{money(p.amountMinor)}</Td>
                  <Td>{METHOD_LABEL[p.method]}</Td>
                  <Td className="font-mono text-xs">{p.transactionId}</Td>
                  <Td>
                    {date(p.periodStart)} – {date(p.periodEnd)}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>

        <Card title="Marketplace listing">
          {b.listingRemoved ? (
            <p className="mb-3 text-sm">
              <Badge tone="bad">Removed</Badge> {date(b.listingRemoved.at)}: {b.listingRemoved.reason}
            </p>
          ) : (
            <p className="mb-3 text-sm text-slate">
              {b.published ? 'Published on the marketplace.' : 'Not published by the owner.'} Remove only fake, offensive or
              impersonating listings.
            </p>
          )}
          <ListingForm businessId={b.id} removed={b.listingRemoved !== null} />
        </Card>

        <Card title="Admin actions on this business" className="lg:col-span-3">
          {actions.length === 0 ? (
            <Empty>No admin actions yet.</Empty>
          ) : (
            <Table head={['When', 'Action', 'Reason']}>
              {actions.map((a) => (
                <tr key={a.id}>
                  <Td>{dateTime(a.createdAt)}</Td>
                  <Td>{ACTION_LABEL[a.action] ?? a.action}</Td>
                  <Td>{a.reason}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[8rem_1fr] gap-2">
      <dt className="text-slate">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
