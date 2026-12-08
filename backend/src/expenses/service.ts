import { DateTime } from 'luxon';
import {
  EXPENSE_CATEGORIES,
  type Expense as ExpenseDto,
  type ExpenseCategory,
  type ExpenseOccurrence,
  type ProfitMonth,
  type ProfitReport,
} from '@scalivo/shared';
import { monthlyRevenue } from '../analytics/report.js';
import { Expense } from '../models/Expense.js';

/**
 * Expenses as they fall in months, and profit on top of them.
 *
 * Revenue is the analytics report's own definition — completed appointments'
 * price, bucketed by the business-local month the appointment started in.
 * Deposits kept on a no-show are deliberately NOT added: the analytics page
 * does not count them, and two screens disagreeing about "revenue" for the
 * same month is worse than either definition.
 */

export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

type StoredExpense = {
  _id: unknown;
  category: string;
  amountMinor: number;
  date: string;
  month: string;
  note?: string | null;
  recurring?: boolean | null;
  endMonth?: string | null;
  createdAt?: Date | null;
};

/** Does this expense count in `month`? */
export function appliesIn(expense: Pick<StoredExpense, 'month' | 'recurring' | 'endMonth'>, month: string): boolean {
  if (!expense.recurring) return expense.month === month;
  return expense.month <= month && (expense.endMonth == null || month <= expense.endMonth);
}

/** The day a recurring expense lands on in `month`: same day, clamped to the month's end. */
export function occursOn(expense: Pick<StoredExpense, 'date' | 'recurring'>, month: string): string {
  if (!expense.recurring) return expense.date;
  const first = DateTime.fromISO(`${month}-01`);
  const day = Math.min(Number(expense.date.slice(8, 10)), first.daysInMonth ?? 28);
  return first.set({ day }).toISODate()!;
}

export function toDto(expense: StoredExpense): ExpenseDto {
  return {
    id: String(expense._id),
    category: expense.category as ExpenseCategory,
    amountMinor: expense.amountMinor,
    date: expense.date,
    note: expense.note ?? '',
    recurring: !!expense.recurring,
    endMonth: expense.recurring ? (expense.endMonth ?? null) : null,
    createdAt: (expense.createdAt ?? new Date(0)).toISOString(),
  };
}

export function toOccurrence(expense: StoredExpense, month: string): ExpenseOccurrence {
  return { ...toDto(expense), occursOn: occursOn(expense, month) };
}

/** The Mongo filter for every expense that counts in at least one month of [from, to]. */
export function coveringFilter(businessId: string, from: string, to: string) {
  return {
    businessId,
    month: { $lte: to },
    $or: [
      { recurring: { $ne: true }, month: { $gte: from, $lte: to } },
      { recurring: true, $or: [{ endMonth: null }, { endMonth: { $gte: from } }] },
    ],
  };
}

/** `YYYY-MM` labels from `count - 1` months before `month` up to `month`. */
export function monthsEnding(month: string, count: number): string[] {
  const last = DateTime.fromISO(`${month}-01`);
  return Array.from({ length: count }, (_, i) =>
    last.minus({ months: count - 1 - i }).toFormat('yyyy-MM'),
  );
}

export function currentMonth(timezone: string, now = new Date()): string {
  return DateTime.fromJSDate(now, { zone: timezone }).toFormat('yyyy-MM');
}

export async function buildProfit(options: {
  businessId: string;
  timezone: string;
  month: string;
  months: number;
}): Promise<ProfitReport> {
  const { businessId, timezone, month } = options;
  const months = monthsEnding(month, options.months);
  const first = months[0]!;

  const [revenue, expenses] = await Promise.all([
    monthlyRevenue(businessId, timezone, first, month),
    Expense.find(coveringFilter(businessId, first, month)).lean<StoredExpense[]>(),
  ]);

  const trend: ProfitMonth[] = months.map((m) => {
    const revenueMinor = revenue.get(m) ?? 0;
    const expensesMinor = expenses
      .filter((e) => appliesIn(e, m))
      .reduce((sum, e) => sum + e.amountMinor, 0);
    return { month: m, revenueMinor, expensesMinor, profitMinor: revenueMinor - expensesMinor };
  });

  const current = trend[trend.length - 1]!;
  const totals = new Map<string, number>();
  for (const e of expenses) {
    if (appliesIn(e, month)) totals.set(e.category, (totals.get(e.category) ?? 0) + e.amountMinor);
  }
  const byCategory = EXPENSE_CATEGORIES.filter((c) => totals.has(c))
    .map((category) => ({ category, amountMinor: totals.get(category)! }))
    .sort((a, b) => b.amountMinor - a.amountMinor);

  return {
    ...current,
    marginRate: current.revenueMinor > 0 ? current.profitMinor / current.revenueMinor : null,
    byCategory,
    trend,
  };
}
