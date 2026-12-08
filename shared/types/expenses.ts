/**
 * Expenses and profit.
 *
 * Money is integer minor units (paisa), as everywhere else. Dates are
 * business-local calendar dates (`YYYY-MM-DD`) and months are `YYYY-MM`: an
 * expense is something that happened on a day in the owner's calendar, not at
 * an instant, so there is no timezone to get wrong.
 *
 * A recurring expense is ONE stored row that counts once in every month from
 * the month of its `date` to `endMonth` (inclusive, open-ended when null). It
 * is never copied forward: editing the rent edits every month it covers.
 */

export const EXPENSE_CATEGORIES = [
  'rent',
  'salaries',
  'supplies',
  'utilities',
  'marketing',
  'equipment',
  'other',
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
  rent: 'Rent',
  salaries: 'Salaries',
  supplies: 'Products & supplies',
  utilities: 'Utilities',
  marketing: 'Marketing',
  equipment: 'Equipment',
  other: 'Other',
};

export interface Expense {
  id: string;
  category: ExpenseCategory;
  amountMinor: number;
  /** The day it was paid; for a recurring expense, the first month it counts in. */
  date: string;
  note: string;
  recurring: boolean;
  /** Last month a recurring expense counts in, inclusive. Null = still running. */
  endMonth: string | null;
  createdAt: string;
}

/** One expense as it falls in a given month — a recurring one dated in that month. */
export interface ExpenseOccurrence extends Expense {
  /** The day it counts on in this month (the original day, clamped to month end). */
  occursOn: string;
}

export interface ExpenseInput {
  category: ExpenseCategory;
  amountMinor: number;
  date: string;
  note?: string;
  recurring?: boolean;
  endMonth?: string | null;
}

export interface ExpenseList {
  /** The month asked for, or null for the unfiltered list. */
  month: string | null;
  expenses: ExpenseOccurrence[];
  /** Sum over every expense in the month (not just this page). Null when unfiltered. */
  totalMinor: number | null;
  page: number;
  pageSize: number;
  total: number;
}

export interface ProfitMonth {
  month: string;
  /** Completed appointments — the same number as the analytics report's revenue. */
  revenueMinor: number;
  expensesMinor: number;
  profitMinor: number;
}

export interface ProfitReport extends ProfitMonth {
  /** profit / revenue; null when there was no revenue (not 0%, and not -∞). */
  marginRate: number | null;
  byCategory: { category: ExpenseCategory; amountMinor: number }[];
  /** Oldest first, ending with `month`. */
  trend: ProfitMonth[];
}
