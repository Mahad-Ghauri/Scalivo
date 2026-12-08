'use client';

import { useState, useTransition } from 'react';
import {
  LOYALTY_MAX_POINTS_PER_100,
  LOYALTY_MAX_REWARD_POINTS,
  LOYALTY_MAX_REWARDS,
  LOYALTY_REWARD_DESCRIPTION_MAX,
  LOYALTY_REWARD_NAME_MAX,
  type LoyaltyReward,
  type LoyaltySettings,
} from '@scalivo/shared';
import { deleteRewardAction, saveRewardAction, setPointsRateAction } from '@/lib/actions/loyalty';

const input = 'w-full rounded-md border border-line px-3 py-2 text-sm';
const primary = 'rounded-full bg-ink px-4 py-1.5 text-sm font-semibold text-white disabled:opacity-60';

interface Draft {
  name: string;
  pointsCost: string;
  description: string;
  active: boolean;
}

const blank: Draft = { name: '', pointsCost: '', description: '', active: true };

/**
 * The owner's loyalty setup: the points rate and the rewards on offer.
 *
 * `canEdit` is false for anyone but the owner; they see the setup read-only.
 * The server refuses their writes either way.
 */
export function LoyaltyManager({
  businessId,
  initial,
  canEdit,
}: {
  businessId: string;
  initial: LoyaltySettings;
  canEdit: boolean;
}) {
  const [rate, setRate] = useState(String(initial.pointsPer100));
  const [savedRate, setSavedRate] = useState(initial.pointsPer100);
  const [rewards, setRewards] = useState<LoyaltyReward[]>(initial.rewards);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(blank);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const sorted = [...rewards].sort((a, b) => a.pointsCost - b.pointsCost);

  function saveRate() {
    const n = Number(rate);
    if (!Number.isInteger(n) || n < 1 || n > LOYALTY_MAX_POINTS_PER_100) {
      setError(`Points per Rs 100 must be a whole number from 1 to ${LOYALTY_MAX_POINTS_PER_100}.`);
      return;
    }
    setError(null);
    start(async () => {
      const res = await setPointsRateAction(businessId, n);
      if (!res.ok) return setError(res.error);
      setSavedRate(res.data.pointsPer100);
    });
  }

  function edit(reward: LoyaltyReward | null) {
    setError(null);
    setEditing(reward ? reward.id : 'new');
    setDraft(
      reward
        ? {
            name: reward.name,
            pointsCost: String(reward.pointsCost),
            description: reward.description ?? '',
            active: reward.active,
          }
        : blank,
    );
  }

  function saveReward() {
    const cost = Number(draft.pointsCost);
    if (!draft.name.trim()) return setError('Give the reward a name.');
    if (!Number.isInteger(cost) || cost < 1 || cost > LOYALTY_MAX_REWARD_POINTS)
      return setError('Points must be a whole number above zero.');
    setError(null);
    const id = editing === 'new' ? null : editing;
    start(async () => {
      const res = await saveRewardAction(businessId, id, {
        name: draft.name.trim(),
        pointsCost: cost,
        description: draft.description.trim() || null,
        active: draft.active,
      });
      if (!res.ok) return setError(res.error);
      setRewards((list) => (id ? list.map((r) => (r.id === id ? res.data : r)) : [...list, res.data]));
      setEditing(null);
    });
  }

  function toggle(reward: LoyaltyReward) {
    start(async () => {
      const res = await saveRewardAction(businessId, reward.id, { active: !reward.active });
      if (!res.ok) return setError(res.error);
      setRewards((list) => list.map((r) => (r.id === reward.id ? res.data : r)));
    });
  }

  function remove(reward: LoyaltyReward) {
    if (!window.confirm(`Remove “${reward.name}”? Past redemptions keep their name.`)) return;
    start(async () => {
      const res = await deleteRewardAction(businessId, reward.id);
      if (!res.ok) return setError(res.error);
      setRewards((list) => list.filter((r) => r.id !== reward.id));
    });
  }

  const form = (
    <div className="space-y-3 rounded-xl border border-brand bg-brand/5 p-4">
      <label className="block text-sm font-medium text-ink">
        Reward
        <input
          className={`${input} mt-1`}
          value={draft.name}
          maxLength={LOYALTY_REWARD_NAME_MAX}
          placeholder="Free facial"
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
      </label>
      <label className="block text-sm font-medium text-ink">
        Points needed
        <input
          className={`${input} mt-1 w-32`}
          inputMode="numeric"
          value={draft.pointsCost}
          placeholder="500"
          onChange={(e) => setDraft({ ...draft, pointsCost: e.target.value })}
        />
      </label>
      <label className="block text-sm font-medium text-ink">
        Details <span className="font-normal text-muted">(optional, shown to customers)</span>
        <input
          className={`${input} mt-1`}
          value={draft.description}
          maxLength={LOYALTY_REWARD_DESCRIPTION_MAX}
          placeholder="Any 60-minute facial"
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
        />
      </label>
      <label className="flex items-center gap-2 text-sm text-ink">
        <input
          type="checkbox"
          checked={draft.active}
          onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
        />
        Offer this reward to customers
      </label>
      <div className="flex gap-2">
        <button type="button" className={primary} disabled={pending} onClick={saveReward}>
          {pending ? 'Saving…' : 'Save reward'}
        </button>
        <button type="button" className="rounded-full px-3 py-1.5 text-sm text-muted hover:text-ink" onClick={() => setEditing(null)}>
          Cancel
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      {!canEdit && (
        <p className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-muted">
          Only the business owner can change loyalty rewards.
        </p>
      )}

      <section className="rounded-2xl border border-line bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-ink">How customers earn points</h2>
        <p className="mt-1 text-sm text-muted">
          Points come from completed visits. Changing the rate recalculates every customer’s points.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm text-ink">
          {canEdit ? (
            <>
              <input
                aria-label="Points per Rs 100"
                className="w-20 rounded-md border border-line px-2 py-1 text-sm"
                inputMode="numeric"
                value={rate}
                onChange={(e) => setRate(e.target.value)}
              />
              <span>points for every Rs 100 spent</span>
              {Number(rate) !== savedRate && (
                <button type="button" className={primary} disabled={pending} onClick={saveRate}>
                  Save
                </button>
              )}
            </>
          ) : (
            <span>
              <strong>{savedRate}</strong> {savedRate === 1 ? 'point' : 'points'} for every Rs 100 spent
            </span>
          )}
        </div>
      </section>

      <section className="rounded-2xl border border-line bg-white p-6 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-ink">Rewards</h2>
            <p className="mt-1 text-sm text-muted">
              Customers are told on WhatsApp when they earn one. You redeem it from their customer page.
            </p>
          </div>
          {canEdit && editing === null && rewards.length < LOYALTY_MAX_REWARDS && (
            <button type="button" className={primary} onClick={() => edit(null)}>
              Add reward
            </button>
          )}
        </div>

        <div className="mt-4 space-y-3">
          {editing === 'new' && form}
          {sorted.length === 0 && editing !== 'new' && (
            <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">
              No rewards yet. Add one, like “500 points → Free facial”.
            </p>
          )}
          {sorted.map((reward) =>
            editing === reward.id ? (
              <div key={reward.id}>{form}</div>
            ) : (
              <div
                key={reward.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line p-4 ${reward.active ? '' : 'opacity-60'}`}
              >
                <div className="min-w-0">
                  <p className="font-semibold text-ink">
                    {reward.name}
                    {!reward.active && <span className="ml-2 text-xs font-medium text-muted">Off</span>}
                  </p>
                  {reward.description && <p className="text-sm text-muted">{reward.description}</p>}
                </div>
                <div className="flex items-center gap-4 text-sm">
                  <span className="font-semibold text-brand">{reward.pointsCost.toLocaleString('en-PK')} pts</span>
                  {canEdit && (
                    <>
                      <button type="button" className="font-medium text-brand hover:underline" onClick={() => edit(reward)}>
                        Edit
                      </button>
                      <button type="button" className="text-muted hover:text-ink" disabled={pending} onClick={() => toggle(reward)}>
                        {reward.active ? 'Turn off' : 'Turn on'}
                      </button>
                      <button type="button" className="text-muted hover:text-red-700" disabled={pending} onClick={() => remove(reward)}>
                        Remove
                      </button>
                    </>
                  )}
                </div>
              </div>
            ),
          )}
        </div>
      </section>

      {error && <p className="text-sm text-red-700" role="alert">{error}</p>}
    </div>
  );
}
