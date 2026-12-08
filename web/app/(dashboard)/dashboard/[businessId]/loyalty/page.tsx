import type { LoyaltySettings } from '@scalivo/shared';
import { LoyaltyManager } from '@/components/dashboard/LoyaltyManager';
import { fetchApi } from '@/lib/api-client';
import { getCurrentUser } from '@/lib/auth/user';

/** Loyalty rewards (3.5): the rate and the rewards. Editable by the owner only. */
export default async function LoyaltyPage({ params }: { params: Promise<{ businessId: string }> }) {
  const { businessId } = await params;
  const [session, settings] = await Promise.all([
    getCurrentUser(),
    fetchApi<LoyaltySettings>(`/businesses/${businessId}/loyalty`, { cache: 'no-store' }).catch(() => null),
  ]);

  return (
    <div className="space-y-6 py-2">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink lowercase font-display">loyalty</h1>
        <p className="mt-1 text-[15px] text-muted">
          Reward regulars: customers earn points on every completed visit and spend them on rewards you choose.
        </p>
      </div>
      {settings ? (
        <LoyaltyManager businessId={businessId} initial={settings} canEdit={session?.user.role === 'owner'} />
      ) : (
        <div className="rounded-2xl border border-red-100 bg-red-50 p-12 text-center shadow-sm">
          <h2 className="text-lg font-semibold text-red-900">Failed to load loyalty rewards</h2>
          <p className="mt-2 text-sm font-medium text-red-700">Please try refreshing.</p>
        </div>
      )}
    </div>
  );
}
