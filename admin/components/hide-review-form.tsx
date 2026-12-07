'use client';

import { useActionState } from 'react';
import { hideReview } from '@/lib/actions';
import { idle } from '@/lib/form-state';
import { Input, Outcome, Submit } from './form';

export function HideReviewForm({ reviewId }: { reviewId: string }) {
  const [state, action] = useActionState(hideReview.bind(null, reviewId), idle);
  const name = `reason-${reviewId}`;
  return (
    <form action={action} className="mt-4 flex flex-wrap items-start gap-3 border-t border-line pt-4" noValidate>
      <div className="min-w-64 flex-1">
        <label htmlFor={name} className="sr-only">
          Reason for hiding
        </label>
        <Input name="reason" id={name} placeholder="Reason for hiding" error={state.fields?.reason} />
        {state.fields?.reason && (
          <p id={`${name}-error`} className="mt-1 text-xs text-bad">
            {state.fields.reason}
          </p>
        )}
      </div>
      <Submit tone="danger">Hide review</Submit>
      <Outcome state={state} />
    </form>
  );
}
