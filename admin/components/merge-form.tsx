'use client';

import { useActionState } from 'react';
import { mergeCustomers } from '@/lib/actions';
import { idle } from '@/lib/form-state';
import { date } from '@/lib/format';
import type { Customer } from '@/lib/schemas';
import { Field, Input, Outcome, Submit } from './form';

/**
 * Pick the record to keep and the duplicate to fold into it. Merging cannot
 * be undone: the duplicate's profile is deleted.
 */
export function MergeForm({ businessId, customers }: { businessId: string; customers: Customer[] }) {
  const [state, action] = useActionState(mergeCustomers.bind(null, businessId), idle);
  return (
    <form action={action} className="space-y-4" noValidate>
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-line text-xs uppercase tracking-wide text-slate">
            <tr>
              <th className="px-3 py-2">Keep</th>
              <th className="px-3 py-2">Duplicate</th>
              <th className="px-3 py-2">Name</th>
              <th className="px-3 py-2">Phone</th>
              <th className="px-3 py-2">Visits</th>
              <th className="px-3 py-2">Last booking</th>
              <th className="px-3 py-2">Customer since</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {customers.map((c) => {
              const label = c.name ?? c.phone ?? c.clientId;
              return (
                <tr key={c.clientId}>
                  <td className="px-3 py-2">
                    <input type="radio" name="keepClientId" value={c.clientId} aria-label={`Keep ${label}`} />
                  </td>
                  <td className="px-3 py-2">
                    <input type="radio" name="mergeClientId" value={c.clientId} aria-label={`Merge ${label} into the kept customer`} />
                  </td>
                  <td className="px-3 py-2">
                    {c.name ?? <span className="text-slate">No name</span>}
                    {c.marketingOptOut && <span className="ml-2 text-xs text-slate">(opted out)</span>}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">{c.phone ? `+${c.phone}` : '—'}</td>
                  <td className="px-3 py-2">{c.totalVisits}</td>
                  <td className="px-3 py-2">{date(c.lastBookingAt)}</td>
                  <td className="px-3 py-2">{date(c.createdAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {(state.fields?.keepClientId ?? state.fields?.mergeClientId) && (
        <p className="text-xs text-bad">{state.fields.keepClientId ?? state.fields.mergeClientId}</p>
      )}
      <Field label="Reason" name="reason" id="merge-reason" error={state.fields?.reason}>
        <Input name="reason" id="merge-reason" error={state.fields?.reason} placeholder="Owner confirmed both numbers are the same person" />
      </Field>
      <div className="flex flex-wrap items-center gap-4">
        <Submit tone="danger">Merge customers</Submit>
        <Outcome state={state} />
      </div>
    </form>
  );
}
