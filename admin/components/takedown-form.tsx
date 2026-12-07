'use client';

import { useActionState, useId } from 'react';
import { takeDownImage } from '@/lib/actions';
import { idle } from '@/lib/form-state';
import { Field, Input, Outcome, Submit } from './form';

export function TakedownForm({ businessId, imageId }: { businessId: string; imageId: string }) {
  const [state, action] = useActionState(takeDownImage.bind(null, businessId, imageId), idle);
  const id = useId();
  return (
    <form action={action} className="space-y-2" noValidate>
      <Field label="Reason" name="reason" id={id} error={state.fields?.reason}>
        <Input name="reason" id={id} error={state.fields?.reason} />
      </Field>
      <div className="flex flex-wrap items-center gap-3">
        <Submit tone="danger">Take down</Submit>
        <Outcome state={state} />
      </div>
    </form>
  );
}
