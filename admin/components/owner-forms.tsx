'use client';

import { useActionState, useId } from 'react';
import { issuePasswordLink, setOwnerAccess, transferOwnership } from '@/lib/actions';
import { idle } from '@/lib/form-state';
import { Field, Input, Outcome, Submit } from './form';
import { OneTimeLink } from './one-time-link';

/** Issues a one-hour link for the owner to set a new password themselves. */
export function PasswordLinkForm({ businessId, ownerId }: { businessId: string; ownerId: string }) {
  const [state, action] = useActionState(issuePasswordLink.bind(null, businessId, ownerId), idle);
  const id = useId();
  return (
    <form action={action} className="space-y-3" noValidate>
      <Field label="Reason for the password link" name="reason" id={id} error={state.fields?.reason}>
        <Input name="reason" id={id} error={state.fields?.reason} placeholder="Owner asked on WhatsApp, number verified" />
      </Field>
      <div className="flex flex-wrap items-center gap-4">
        <Submit>Create password link</Submit>
        <Outcome state={state} />
      </div>
      {state.link && <OneTimeLink link={state.link} />}
    </form>
  );
}

/** Disabling signs the owner out on every device and refuses their login until re-enabled. */
export function OwnerAccessForm({ businessId, ownerId, disabled }: { businessId: string; ownerId: string; disabled: boolean }) {
  const [state, action] = useActionState(setOwnerAccess.bind(null, businessId, ownerId, !disabled), idle);
  const id = useId();
  return (
    <form action={action} className="space-y-3" noValidate>
      <Field
        label={disabled ? 'Reason for re-enabling' : 'Reason for disabling'}
        name="reason"
        id={id}
        error={state.fields?.reason}
        hint={disabled ? undefined : 'Only for abuse, fraud or a written request. Never for non-payment.'}
      >
        <Input name="reason" id={id} error={state.fields?.reason} />
      </Field>
      <div className="flex flex-wrap items-center gap-4">
        <Submit tone={disabled ? 'primary' : 'danger'}>{disabled ? 'Re-enable account' : 'Disable account'}</Submit>
        <Outcome state={state} />
      </div>
    </form>
  );
}

export function TransferForm({ businessId }: { businessId: string }) {
  const [state, action] = useActionState(transferOwnership.bind(null, businessId), idle);
  return (
    <form action={action} className="space-y-3" noValidate>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="New owner’s email" name="email" id="transfer-email" error={state.fields?.email}>
          <Input name="email" id="transfer-email" type="email" autoComplete="off" error={state.fields?.email} />
        </Field>
        <Field label="Their name" name="name" id="transfer-name" hint="Used only if the email has no account yet.">
          <Input name="name" id="transfer-name" autoComplete="off" />
        </Field>
      </div>
      <Field label="Reason" name="reason" id="transfer-reason" error={state.fields?.reason}>
        <Input name="reason" id="transfer-reason" error={state.fields?.reason} placeholder="Signed letter from both parties, ref …" />
      </Field>
      <div className="flex flex-wrap items-center gap-4">
        <Submit tone="danger">Transfer ownership</Submit>
        <Outcome state={state} />
      </div>
      {state.link && <OneTimeLink link={state.link} />}
    </form>
  );
}
