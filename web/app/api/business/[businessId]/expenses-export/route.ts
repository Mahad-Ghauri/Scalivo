import { NextResponse } from 'next/server';
import { API_BASE } from '@/lib/api-client';
import { getSessionToken } from '@/lib/auth/session';

/**
 * One month's expenses as CSV, downloaded with the owner's session. Only the
 * `month` key is forwarded, so this reaches nothing but the export.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ businessId: string }> },
) {
  const token = await getSessionToken();
  if (!token) return NextResponse.json({ error: 'not signed in' }, { status: 401 });

  const { businessId } = await params;
  const month = new URL(request.url).searchParams.get('month') ?? '';
  const target = new URL(
    `/businesses/${encodeURIComponent(businessId)}/expenses/export.csv`,
    API_BASE,
  );
  target.searchParams.set('month', month);

  try {
    const res = await fetch(target, {
      cache: 'no-store',
      signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      return new NextResponse(await res.text(), {
        status: res.status,
        headers: { 'content-type': res.headers.get('content-type') ?? 'application/json' },
      });
    }
    return new NextResponse(res.body, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition':
          res.headers.get('content-disposition') ?? 'attachment; filename="expenses.csv"',
        'cache-control': 'no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Could not reach the server.' }, { status: 502 });
  }
}
