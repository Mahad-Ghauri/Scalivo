import type { Metadata } from 'next';
import Link from 'next/link';
import { Card, Empty, PageHeader, Pagination, Table, Td } from '@/components/ui';
import { adminApi } from '@/lib/api';
import { METHOD_LABEL, date, money } from '@/lib/format';
import { listHref, pageParam } from '@/lib/links';
import { paymentListSchema } from '@/lib/schemas';

export const metadata: Metadata = { title: 'Payments' };

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const page = pageParam((await searchParams).page);
  const data = await adminApi(`/admin/payments?page=${page}`, paymentListSchema);
  return (
    <>
      <PageHeader
        title="Payments"
        description="Every subscription payment and refund recorded. To record one, open the business."
      />
      <Card>
        {data.payments.length === 0 ? (
          <Empty>No payments recorded yet.</Empty>
        ) : (
          <Table head={['Received', 'Business', 'Amount', 'Method', 'Reference', 'Covers', 'Note']}>
            {data.payments.map((p) => (
              <tr key={p.id}>
                <Td>{date(p.receivedAt)}</Td>
                <Td>
                  <Link href={`/businesses/${p.businessId}`} className="text-teal hover:underline">
                    {p.businessName ?? 'Deleted business'}
                  </Link>
                </Td>
                <Td className={p.amountMinor < 0 ? 'text-bad' : ''}>{money(p.amountMinor)}</Td>
                <Td>{METHOD_LABEL[p.method]}</Td>
                <Td className="font-mono text-xs">{p.transactionId}</Td>
                <Td>
                  {date(p.periodStart)} – {date(p.periodEnd)}
                </Td>
                <Td>{p.note ?? ''}</Td>
              </tr>
            ))}
          </Table>
        )}
        <Pagination page={data.page} pageSize={data.pageSize} total={data.total} href={(p) => listHref('/payments', { page: p })} />
      </Card>
    </>
  );
}
