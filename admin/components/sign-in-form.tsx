'use client';

import { useActionState } from 'react';
import { signIn } from '@/lib/actions';
import { idle } from '@/lib/form-state';
import { Field, Input, Outcome, Submit } from './form';

export function SignInForm() {
  const [state, action] = useActionState(signIn, idle);
  return (
    <form action={action} className="mt-6 space-y-4" noValidate>
      <Field label="Email" name="email" error={state.fields?.email}>
        <Input name="email" type="email" autoComplete="username" required error={state.fields?.email} />
      </Field>
      <Field label="Password" name="password" error={state.fields?.password}>
        <Input name="password" type="password" autoComplete="current-password" required error={state.fields?.password} />
      </Field>
      <Outcome state={state} />
      <Submit>Sign in</Submit>
    </form>
  );
}
