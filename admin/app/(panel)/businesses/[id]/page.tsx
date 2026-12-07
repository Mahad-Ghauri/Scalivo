import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ListingForm } from '@/components/listing-form';
import { OwnerAccessForm, PasswordLinkForm, TransferForm } from '@/components/owner-forms';
import { PaymentForm } from '@/components/payment-form';
import { PlanForm } from '@/components/plan-form';
import { Badge, Card, Empty, PageHeader, Table, Td } from '@/components/ui';
import { ApiError, adminApi } from '@/lib/api';
import { ACTION_LABEL, METHOD_LABEL, date, dateTime, money, planLabel, relativeDays, whatsappTone } from '@/lib/format';
import { graceEnds, renewalMessage, whatsappLink } from '@/lib/renewal';
import { type Business, businessDetailSchema } from '@/lib/schemas';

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
  const { business: b, owners, renewal, plan, payments, actions } = await load(id);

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

        {b.paidUntil && (
          <Card title="Renewal" className="lg:col-span-3">
            <RenewalPanel business={b} paidUntil={b.paidUntil} amountMinor={renewal?.amountMinor ?? null} />
          </Card>
        )}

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

        <Card title="Owners" className="lg:col-span-3">
          {owners.length === 0 ? (
            <Empty>No owner account. Transfer ownership below to give it one.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {owners.map((o) => (
                <li key={o.id} className="grid gap-5 py-4 first:pt-0 last:pb-0 lg:grid-cols-[14rem_1fr_1fr]">
                  <div className="text-sm">
                    <p className="font-medium">{o.name ?? 'No name'}</p>
                    <p className="text-slate">{o.email}</p>
                    <p className="mt-1">
                      {o.disabled ? (
                        <Badge tone="bad">Disabled {date(o.disabled.at)}</Badge>
                      ) : (
                        <Badge tone="good">Active</Badge>
                      )}
                    </p>
                    {o.disabled && <p className="mt-1 text-xs text-slate">{o.disabled.reason}</p>}
                  </div>
                  <PasswordLinkForm businessId={b.id} ownerId={o.id} />
                  <OwnerAccessForm businessId={b.id} ownerId={o.id} disabled={o.disabled !== null} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card title="Transfer ownership" className="lg:col-span-2">
          <p className="mb-4 text-sm text-slate">
            Only with written consent from the current owner, or proof the business was sold. The current owner loses
            access at once.
          </p>
          <TransferForm businessId={b.id} />
        </Card>

        <Card title="Customers and images">
          <ul className="space-y-3 text-sm">
            <li>
              <Link href={`/businesses/${b.id}/customers`} className="font-medium text-teal hover:underline">
                Merge duplicate customers →
              </Link>
              <p className="text-slate">When one person has two records, usually from a second number.</p>
            </li>
            <li>
              <Link href={`/businesses/${b.id}/images`} className="font-medium text-teal hover:underline">
                Review images →
              </Link>
              <p className="text-slate">Take down a photo that is offensive, someone else’s, or shows a person without consent.</p>
            </li>
          </ul>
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

/** Whether an automatic push went out for this paid period. */
const sentFor = (sent: Date | null | undefined, paidUntil: Date) => sent?.getTime() === paidUntil.getTime();

function RenewalPanel({ business: b, paidUntil, amountMinor }: { business: Business; paidUntil: Date; amountMinor: number | null }) {
  const now = new Date();
  const overdue = paidUntil.getTime() <= now.getTime();
  const link = whatsappLink(
    b.whatsappPhone,
    renewalMessage({ businessName: b.name, planLabel: planLabel(b.plan), amountMinor, paidUntil, now }),
  );
  const reminders = b.renewalReminders;
  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_auto] lg:items-start">
      <dl className="space-y-2 text-sm">
        <Row label="Paid until">
          {date(paidUntil)} ({relativeDays(paidUntil, now)}){' '}
          {overdue && <Badge tone="bad">Grace period until {date(graceEnds(paidUntil))}</Badge>}
        </Row>
        <Row label="Amount">{amountMinor === null ? '—' : money(amountMinor)}</Row>
        <Row label="App reminders">
          5 days before: {sentFor(reminders?.due, paidUntil) ? 'sent' : 'not yet'} · Grace period:{' '}
          {sentFor(reminders?.grace, paidUntil) ? 'sent' : 'not yet'}
        </Row>
      </dl>
      <div className="text-sm">
        {link ? (
          <a
            href={link}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex rounded-lg bg-forest px-4 py-2 font-semibold text-white hover:bg-teal"
          >
            Message owner on WhatsApp
          </a>
        ) : (
          <p className="text-slate">The business&rsquo;s WhatsApp number is unknown. Remind the owner another way.</p>
        )}
        <p className="mt-2 max-w-xs text-xs text-slate">Opens WhatsApp with the reminder typed in. Check it, then send.</p>
      </div>
    </div>
  );
}
