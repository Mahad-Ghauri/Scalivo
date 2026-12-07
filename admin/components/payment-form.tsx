'use client';

import { useActionState } from 'react';
import { recordPayment } from '@/lib/actions';
import { METHOD_LABEL } from '@/lib/format';
import { idle } from '@/lib/form-state';
import { PAYMENT_METHODS } from '@/lib/schemas';
import { Field, Input, Outcome, Select, Submit } from './form';

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Karachi' });

export function PaymentForm({ businessId }: { businessId: string }) {
  const [state, action] = useActionState(recordPayment.bind(null, businessId), idle);
  const e = state.fields ?? {};
  return (
    <form action={action} key={state.ok ? state.message : 'form'} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" noValidate>
      <Field label="Type" name="kind" error={e.kind}>
        <Select
          name="kind"
          options={[
            ['payment', 'Payment'],
            ['refund', 'Refund'],
          ]}
        />
      </Field>
      <Field label="Amount (Rs)" name="amount" error={e.amount ?? e.amountMinor}>
        <Input name="amount" inputMode="decimal" placeholder="3999" error={e.amount} />
      </Field>
      <Field label="Method" name="method" error={e.method}>
        <Select name="method" options={PAYMENT_METHODS.map((m) => [m, METHOD_LABEL[m]!])} />
      </Field>
      <Field label="Transaction ID" name="transactionId" error={e.transactionId}>
        <Input name="transactionId" error={e.transactionId} />
      </Field>
      <Field label="Received on" name="receivedOn" error={e.receivedOn ?? e.receivedAt}>
        <Input name="receivedOn" type="date" defaultValue={today()} error={e.receivedOn} />
      </Field>
      <Field label="Covers from" name="periodStart" error={e.periodStart}>
        <Input name="periodStart" type="date" error={e.periodStart} />
      </Field>
      <Field label="Covers to" name="periodEnd" error={e.periodEnd}>
        <Input name="periodEnd" type="date" error={e.periodEnd} />
      </Field>
      <Field label="Note (optional)" name="note" error={e.note}>
        <Input name="note" error={e.note} />
      </Field>
      <div className="flex items-center gap-4 sm:col-span-2 lg:col-span-4">
        <Submit>Record</Submit>
        <Outcome state={state} />
      </div>
    </form>
  );
}
