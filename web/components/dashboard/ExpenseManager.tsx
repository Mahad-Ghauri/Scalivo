'use client';

import { useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  type ExpenseCategory,
  type ExpenseOccurrence,
} from '@scalivo/shared';
import { formatPrice } from '@/lib/format';
import { MONTH_PATTERN, monthLabel, parseRupees, rupeesInput } from '@/lib/expenses';
import {
  deleteExpenseAction,
  saveExpenseAction,
} from '@/app/(dashboard)/dashboard/[businessId]/expenses/actions';

/** The month's expenses, with add / edit / delete in a dialog. */
export function ExpenseManager({
  businessId,
  month,
  today,
  totalLabel,
  expenses,
}: {
  businessId: string;
  month: string;
  /** Business-local YYYY-MM-DD, for a new expense's default date. */
  today: string;
  totalLabel: string;
  expenses: ExpenseOccurrence[];
}) {
  const [editing, setEditing] = useState<ExpenseOccurrence | 'new' | null>(null);
  const defaultDate = today.startsWith(month) ? today : `${month}-01`;

  return (
    <section className="rounded-xl border border-line bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-baseline gap-3">
        <div>
          <h2 className="text-sm font-medium text-muted">Spent in {monthLabel(month)}</h2>
          <p className="mt-1 text-3xl font-display font-semibold text-ink">{totalLabel}</p>
        </div>
        <button
          type="button"
          onClick={() => setEditing('new')}
          className="ml-auto rounded-full bg-ink px-4 py-2 text-[14px] font-medium text-white hover:bg-ink/90"
        >
          Add expense
        </button>
      </div>

      {expenses.length === 0 ? (
        <p className="mt-6 text-[15px] text-muted">
          No expenses this month. Add rent, salaries, products and bills to see your real profit.
        </p>
      ) : (
        <table className="mt-6 w-full text-left text-[15px]">
          <thead className="text-[13px] text-muted">
            <tr>
              <th className="py-2 font-medium">Date</th>
              <th className="py-2 font-medium">Category</th>
              <th className="hidden py-2 font-medium sm:table-cell">Note</th>
              <th className="py-2 text-right font-medium">Amount</th>
              <th className="py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {expenses.map((expense) => (
              <tr key={expense.id}>
                <td className="py-3 tabular-nums text-muted">{expense.occursOn}</td>
                <td className="py-3 text-ink">
                  {EXPENSE_CATEGORY_LABELS[expense.category]}
                  {expense.recurring && (
                    <span className="ml-2 rounded-full bg-line/60 px-2 py-0.5 text-[12px] text-muted">
                      {expense.endMonth ? `Monthly to ${monthLabel(expense.endMonth)}` : 'Monthly'}
                    </span>
                  )}
                </td>
                <td className="hidden max-w-xs truncate py-3 text-muted sm:table-cell">{expense.note}</td>
                <td className="py-3 text-right tabular-nums font-medium text-ink">
                  {formatPrice(expense.amountMinor)}
                </td>
                <td className="py-3 text-right">
                  <button
                    type="button"
                    onClick={() => setEditing(expense)}
                    className="text-[14px] text-muted underline-offset-2 hover:text-ink hover:underline"
                  >
                    Edit
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {editing && (
        <ExpenseDialog
          businessId={businessId}
          expense={editing === 'new' ? null : editing}
          defaultDate={defaultDate}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function ExpenseDialog({
  businessId,
  expense,
  defaultDate,
  onClose,
}: {
  businessId: string;
  expense: ExpenseOccurrence | null;
  defaultDate: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const id = useId();
  const [category, setCategory] = useState<ExpenseCategory>(expense?.category ?? 'supplies');
  const [amount, setAmount] = useState(expense ? rupeesInput(expense.amountMinor) : '');
  const [date, setDate] = useState(expense?.date ?? defaultDate);
  const [recurring, setRecurring] = useState(expense?.recurring ?? false);
  const [endMonth, setEndMonth] = useState(expense?.endMonth ?? '');
  const [note, setNote] = useState(expense?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  function done() {
    onClose();
    router.refresh();
  }

  async function run(action: () => Promise<{ ok: true } | { ok: false; error: string }>) {
    setPending(true);
    const res = await action();
    setPending(false);
    if (!res.ok) return setError(res.error);
    done();
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const amountMinor = parseRupees(amount);
    if (amountMinor === null) return setError('Enter an amount in rupees, above zero.');
    if (recurring && endMonth && !MONTH_PATTERN.test(endMonth)) return setError('Pick an end month.');
    if (recurring && endMonth && endMonth < date.slice(0, 7))
      return setError('The end month is before the start.');
    setError(null);
    await run(() =>
      saveExpenseAction(businessId, expense?.id ?? null, {
        category,
        amountMinor,
        date,
        note: note.trim(),
        recurring,
        endMonth: recurring && endMonth ? endMonth : null,
      }),
    );
  }

  async function remove() {
    if (!expense) return;
    const message = expense.recurring
      ? 'Delete this monthly expense from every month it was counted in? To stop it from now on, set an end month instead.'
      : 'Delete this expense?';
    if (!window.confirm(message)) return;
    await run(() => deleteExpenseAction(businessId, expense.id));
  }

  const field = 'mt-1 w-full rounded-lg border border-line bg-white px-3 py-2 text-[15px] text-ink';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 sm:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${id}-title`}
        className="flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <h2 id={`${id}-title`} className="text-[24px] font-bold tracking-[-0.02em]">
            {expense ? 'Edit expense' : 'New expense'}
          </h2>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 text-muted hover:text-ink">
            ✕
          </button>
        </div>
        <form onSubmit={save} className="space-y-4 overflow-y-auto p-6">
          {error && (
            <div role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">
              {error}
            </div>
          )}
          <fieldset>
            <legend className="text-sm font-medium text-ink">Category</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {EXPENSE_CATEGORIES.map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={category === c}
                  onClick={() => setCategory(c)}
                  className={`rounded-full border px-3 py-1.5 text-[14px] ${
                    category === c ? 'border-ink bg-ink text-white' : 'border-line bg-white text-muted hover:text-ink'
                  }`}
                >
                  {EXPENSE_CATEGORY_LABELS[c]}
                </button>
              ))}
            </div>
          </fieldset>
          <label className="block text-sm font-medium text-ink">
            Amount (Rs)
            <input
              className={field}
              inputMode="decimal"
              required
              placeholder="25,000"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label className="block text-sm font-medium text-ink">
            {recurring ? 'Starts on' : 'Date'}
            <input
              className={field}
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </label>
          <label className="flex items-center gap-3 text-[15px] text-ink">
            <input type="checkbox" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} />
            Repeats every month (rent, salaries, subscriptions)
          </label>
          {recurring && (
            <label className="block text-sm font-medium text-ink">
              Last month (leave empty while it is still running)
              <input
                className={field}
                type="month"
                min={date.slice(0, 7)}
                value={endMonth}
                onChange={(e) => setEndMonth(e.target.value)}
              />
            </label>
          )}
          <label className="block text-sm font-medium text-ink">
            Note (optional)
            <input
              className={field}
              maxLength={280}
              placeholder="Electricity bill"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <div className="flex items-center gap-3 pt-2">
            {expense && (
              <button
                type="button"
                onClick={remove}
                disabled={pending}
                className="rounded-full border border-red-200 px-4 py-2 text-[14px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
              >
                Delete
              </button>
            )}
            <button
              type="submit"
              disabled={pending}
              className="ml-auto rounded-full bg-ink px-5 py-2 text-[14px] font-medium text-white hover:bg-ink/90 disabled:opacity-50"
            >
              {pending ? 'Saving…' : 'Save expense'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
