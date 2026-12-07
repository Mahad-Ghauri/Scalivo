'use client';

import { useActionState, useState } from 'react';
import { changePlan } from '@/lib/actions';
import { idle } from '@/lib/form-state';
import { Field, Input, Outcome, Select, Submit } from './form';

export function PlanForm({ businessId, currentPlan }: { businessId: string; currentPlan: string | null }) {
  const [state, action] = useActionState(changePlan.bind(null, businessId), idle);
  const [trial, setTrial] = useState('keep');
  return (
    <form action={action} className="grid gap-4 sm:grid-cols-2" noValidate>
      <Field label="Plan" name="plan" error={state.fields?.plan}>
        <Select
          name="plan"
          defaultValue={currentPlan ?? 'pro'}
          options={[
            ['growth', 'Growth'],
            ['pro', 'Pro'],
          ]}
        />
      </Field>
      <Field label="Trial" name="trial" error={state.fields?.trial}>
        <Select
          name="trial"
          value={trial}
          onChange={(e) => setTrial(e.target.value)}
          options={[
            ['keep', 'Leave as it is'],
            ['extend', 'Extend from today'],
            ['end', 'End now'],
          ]}
        />
      </Field>
      {trial === 'extend' && (
        <Field label="Trial days from today" name="trialDays" error={state.fields?.trialDays} hint="Up to 90.">
          <Input name="trialDays" type="number" min={1} max={90} defaultValue={14} error={state.fields?.trialDays} />
        </Field>
      )}
      <div className="sm:col-span-2">
        <Field
          label="Reason"
          name="reason"
          error={state.fields?.reason}
          hint="For an upgrade, the payment reference. For a trial change, why."
        >
          <Input name="reason" error={state.fields?.reason} />
        </Field>
      </div>
      <div className="flex items-center gap-4 sm:col-span-2">
        <Submit>Save plan</Submit>
        <Outcome state={state} />
      </div>
    </form>
  );
}
