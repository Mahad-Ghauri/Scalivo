'use client';

import { useActionState } from 'react';
import { setListing } from '@/lib/actions';
import { idle } from '@/lib/form-state';
import { Field, Input, Outcome, Submit } from './form';

export function ListingForm({ businessId, removed }: { businessId: string; removed: boolean }) {
  const [state, action] = useActionState(setListing.bind(null, businessId, !removed), idle);
  return (
    <form action={action} className="space-y-3" noValidate>
      <Field label="Reason" name="reason" id="listing-reason" error={state.fields?.reason}>
        <Input name="reason" id="listing-reason" error={state.fields?.reason} />
      </Field>
      <div className="flex items-center gap-4">
        <Submit tone={removed ? 'primary' : 'danger'}>{removed ? 'Restore listing' : 'Remove listing'}</Submit>
        <Outcome state={state} />
      </div>
    </form>
  );
}
