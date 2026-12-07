'use client';

import type { ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import type { FormState } from '@/lib/form-state';

const control =
  'mt-1 block w-full rounded-lg border border-line bg-white px-3 py-2 text-sm outline-none focus:border-teal focus:ring-2 focus:ring-teal/20';

/** `id` defaults to `name`; pass one when the same field appears twice on a page. */
export function Field({
  label,
  name,
  id = name,
  error,
  children,
  hint,
}: {
  label: string;
  name: string;
  id?: string | undefined;
  error?: string | undefined;
  hint?: string | undefined;
  children?: ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && !error && <p className="mt-1 text-xs text-slate">{hint}</p>}
      {error && (
        <p id={`${id}-error`} className="mt-1 text-xs text-bad">
          {error}
        </p>
      )}
    </div>
  );
}

type InputProps = React.InputHTMLAttributes<HTMLInputElement> & { name: string; error?: string | undefined };

/** `id` defaults to `name`, which is what `Field` points its label at. */
export function Input({ error, name, id = name, ...props }: InputProps) {
  return (
    <input
      id={id}
      name={name}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? `${id}-error` : undefined}
      className={control}
      {...props}
    />
  );
}

export function Select({
  name,
  error,
  options,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & { name: string; error?: string | undefined; options: [string, string][] }) {
  return (
    <select id={name} name={name} aria-invalid={error ? true : undefined} className={control} {...props}>
      {options.map(([value, label]) => (
        <option key={value} value={value}>
          {label}
        </option>
      ))}
    </select>
  );
}

export function Submit({ children, tone = 'primary' }: { children: ReactNode; tone?: 'primary' | 'danger' }) {
  const { pending } = useFormStatus();
  const colours = tone === 'danger' ? 'bg-bad hover:bg-bad/90' : 'bg-forest hover:bg-teal';
  return (
    <button
      type="submit"
      disabled={pending}
      className={`rounded-lg px-4 py-2 text-sm font-semibold text-white disabled:opacity-60 ${colours}`}
    >
      {pending ? 'Saving…' : children}
    </button>
  );
}

/** The result line under a form: success in green, a general error in red. */
export function Outcome({ state }: { state: FormState }) {
  if (!state.message) return null;
  return (
    <p role="status" className={`text-sm ${state.ok ? 'text-good' : 'text-bad'}`}>
      {state.message}
    </p>
  );
}
