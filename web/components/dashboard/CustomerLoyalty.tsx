'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import type { ClientLoyalty } from '@scalivo/shared';
import { redeemRewardAction, undoRedemptionAction } from '@/lib/actions/loyalty';

/**
 * A customer's points on their profile: balance, rewards they can have now,
 * and what they have redeemed. Redeem and Undo are owner-only.
 */
export function CustomerLoyalty({
  businessId,
  clientId,
  initial,
  canRedeem,
  timezone,
}: {
  businessId: string;
  clientId: string;
  initial: ClientLoyalty;
  canRedeem: boolean;
  timezone: string;
}) {
  const [loyalty, setLoyalty] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const day = new Intl.DateTimeFormat('en-US', { timeZone: timezone, month: 'short', day: 'numeric', year: 'numeric' });
  const next = loyalty.rewards.find((r) => !r.affordable);

  function redeem(rewardId: string, name: string, points: number) {
    if (!window.confirm(`Redeem “${name}” for ${points.toLocaleString('en-PK')} points?`)) return;
    setError(null);
    start(async () => {
      const res = await redeemRewardAction(businessId, clientId, rewardId);
      if (!res.ok) return setError(res.error);
      setLoyalty(res.data);
    });
  }

  function undo(redemptionId: string) {
    setError(null);
    start(async () => {
      const res = await undoRedemptionAction(businessId, clientId, redemptionId);
      if (!res.ok) return setError(res.error);
      setLoyalty(res.data);
    });
  }

  return (
    <section>
      <h2 className="mb-4 text-lg font-semibold text-ink">Loyalty</h2>
      <div className="rounded-2xl border border-line bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div>
            <p className="text-[13px] font-medium uppercase tracking-wider text-muted">Points</p>
            <p className="mt-1 text-3xl font-bold text-brand">{loyalty.balance.toLocaleString('en-PK')}</p>
          </div>
          <p className="text-right text-sm text-muted">
            {loyalty.earned.toLocaleString('en-PK')} earned · {loyalty.redeemed.toLocaleString('en-PK')} redeemed
            {next && (
              <>
                <br />
                {(next.pointsCost - loyalty.balance).toLocaleString('en-PK')} to go for {next.name}
              </>
            )}
          </p>
        </div>

        {loyalty.rewards.length === 0 ? (
          <p className="mt-4 text-sm text-muted">
            No rewards set up yet.{' '}
            <Link href={`/dashboard/${businessId}/loyalty`} className="font-medium text-brand hover:underline">
              Add rewards
            </Link>
          </p>
        ) : (
          <ul className="mt-5 divide-y divide-line">
            {loyalty.rewards.map((reward) => (
              <li key={reward.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className={`font-medium ${reward.affordable ? 'text-ink' : 'text-muted'}`}>{reward.name}</p>
                  <p className="text-sm text-muted">{reward.pointsCost.toLocaleString('en-PK')} points</p>
                </div>
                {canRedeem && reward.affordable ? (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => redeem(reward.id, reward.name, reward.pointsCost)}
                    className="rounded-full bg-ink px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    Redeem
                  </button>
                ) : reward.affordable ? (
                  <span className="rounded-full bg-open/10 px-2 py-0.5 text-xs font-medium text-open">Earned</span>
                ) : null}
              </li>
            ))}
          </ul>
        )}

        {loyalty.redemptions.length > 0 && (
          <div className="mt-5 border-t border-line pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">Redeemed</h3>
            <ul className="mt-2 space-y-2 text-sm">
              {loyalty.redemptions.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className={r.undoneAt ? 'text-muted line-through' : 'text-ink'}>
                    {r.rewardName} · {r.points.toLocaleString('en-PK')} pts · {day.format(new Date(r.redeemedAt))}
                  </span>
                  {canRedeem && r.undoable && (
                    <button type="button" disabled={pending} onClick={() => undo(r.id)} className="text-muted hover:text-red-700">
                      Undo
                    </button>
                  )}
                  {r.undoneAt && <span className="text-xs text-muted">Undone</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
        {!canRedeem && <p className="mt-4 text-xs text-muted">Only the business owner can redeem rewards.</p>}
        {error && (
          <p className="mt-3 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}
