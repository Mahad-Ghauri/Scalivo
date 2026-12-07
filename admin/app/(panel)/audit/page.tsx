import type { Metadata } from 'next';
import Link from 'next/link';
import { Card, Empty, PageHeader, Pagination, Table, Td } from '@/components/ui';
import { adminApi } from '@/lib/api';
import { ACTION_LABEL, dateTime } from '@/lib/format';
import { listHref, pageParam } from '@/lib/links';
import { actionListSchema } from '@/lib/schemas';

export const metadata: Metadata = { title: 'Audit log' };

export default async function AuditPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const page = pageParam((await searchParams).page);
  const data = await adminApi(`/admin/actions?page=${page}`, actionListSchema);
  return (
    <>
      <PageHeader title="Audit log" description="Every admin action, newest first. Rows are never edited or deleted." />
      <Card>
        {data.actions.length === 0 ? (
          <Empty>No admin actions yet.</Empty>
        ) : (
          <Table head={['When', 'Admin', 'Action', 'Business', 'Reason']}>
            {data.actions.map((a) => (
              <tr key={a.id}>
                <Td>{dateTime(a.createdAt)}</Td>
                <Td>{a.adminEmail ?? a.adminId}</Td>
                <Td>{ACTION_LABEL[a.action] ?? a.action}</Td>
                <Td>
                  {a.businessId ? (
                    <Link href={`/businesses/${a.businessId}`} className="text-teal hover:underline">
                      {a.businessName ?? 'Deleted business'}
                    </Link>
                  ) : (
                    '—'
                  )}
                </Td>
                <Td>{a.reason}</Td>
              </tr>
            ))}
          </Table>
        )}
        <Pagination page={data.page} pageSize={data.pageSize} total={data.total} href={(p) => listHref('/audit', { page: p })} />
      </Card>
    </>
  );
}
