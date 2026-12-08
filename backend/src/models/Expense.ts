import { Schema, model } from 'mongoose';
import { EXPENSE_CATEGORIES } from '@scalivo/shared';

/**
 * Money going out — the other half of profit.
 *
 * `month` is derived from `date` on save and exists for the index: "which
 * expenses count in March" is a range query on it, for one-offs and recurring
 * ones alike. A recurring row is never duplicated forward; reports expand it.
 */
const expenseSchema = new Schema(
  {
    businessId: { type: String, required: true },
    category: { type: String, required: true, enum: EXPENSE_CATEGORIES },
    amountMinor: { type: Number, required: true, min: 1 },
    /** Business-local `YYYY-MM-DD`. */
    date: { type: String, required: true },
    /** `YYYY-MM` of `date`. */
    month: { type: String, required: true },
    note: { type: String, default: '' },
    recurring: { type: Boolean, default: false },
    /** Inclusive `YYYY-MM`; null while a recurring expense is still running. */
    endMonth: { type: String, default: null },
    createdBy: { type: String, required: true },
  },
  { timestamps: true },
);

expenseSchema.pre('validate', function setMonth() {
  if (typeof this.date === 'string') this.month = this.date.slice(0, 7);
});

expenseSchema.index({ businessId: 1, month: -1, date: -1 });
expenseSchema.index({ businessId: 1, recurring: 1, month: 1 });

export const Expense = model('Expense', expenseSchema);
