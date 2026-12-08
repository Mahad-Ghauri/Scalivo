import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, type ExpenseList } from '@scalivo/shared';
import { getAuth, requireAuth, requireTenant } from '../auth/middleware.js';
import { csvCell } from '../export/format.js';
import { fieldErrors, param } from '../http/params.js';
import { isCalendarDate } from '../lib/time.js';
import { Business } from '../models/Business.js';
import { Expense } from '../models/Expense.js';
import { MONTH, buildProfit, coveringFilter, currentMonth, toDto, toOccurrence } from './service.js';

/**
 * Expenses and profit — owner money, so owner eyes.
 *
 *   GET    /businesses/:id/expenses?month=YYYY-MM&page=     list (a month, or everything)
 *   POST   /businesses/:id/expenses                         owner only
 *   PUT    /businesses/:id/expenses/:expenseId              owner only
 *   DELETE /businesses/:id/expenses/:expenseId              owner only
 *   GET    /businesses/:id/expenses/export.csv?month=       one month as CSV
 *   GET    /businesses/:id/analytics/profit?month=&months=  revenue − expenses
 *
 * requireTenant already keeps staff logins out of every owner route; the
 * explicit role checks below say so here too, so this stays closed the day
 * staff get a scoped API of their own. Admins (support) may read, never write.
 */

const PAGE_SIZE = 50;
/** Rs 100 crore. Anything bigger is a typo with extra zeros. */
const MAX_AMOUNT_MINOR = 100_000_000_00;

const month = z.string().regex(MONTH, 'Use YYYY-MM');

const expenseBody = z
  .object({
    category: z.enum(EXPENSE_CATEGORIES, { message: 'Pick a category' }),
    amountMinor: z
      .number({ message: 'Enter an amount' })
      .int('Enter a whole amount')
      .positive('Enter an amount above zero')
      .max(MAX_AMOUNT_MINOR, 'That amount is too large'),
    date: z.string().refine(isCalendarDate, 'Use YYYY-MM-DD'),
    note: z.string().trim().max(280, 'Keep the note under 280 characters').default(''),
    recurring: z.boolean().default(false),
    endMonth: month.nullable().default(null),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.endMonth && !value.recurring) {
      ctx.addIssue({ code: 'custom', path: ['endMonth'], message: 'Only a monthly expense has an end month' });
    }
    if (value.endMonth && value.endMonth < value.date.slice(0, 7)) {
      ctx.addIssue({ code: 'custom', path: ['endMonth'], message: 'The end month is before the start' });
    }
  });

const listQuery = z.object({
  month: month.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

const profitQuery = z.object({
  month: month.optional(),
  months: z.coerce.number().int().min(1).max(12).default(6),
});

/** Writes: the owner, and only the owner. */
function ownerOnly(_req: Request, res: Response, next: NextFunction): void {
  if (getAuth(res).role !== 'owner') {
    res.status(403).json({ error: 'Only the business owner can change expenses' });
    return;
  }
  next();
}

/** Reads: owner or admin support. Staff never see what the business spends. */
function noStaff(_req: Request, res: Response, next: NextFunction): void {
  const { role } = getAuth(res);
  if (role !== 'owner' && role !== 'admin') {
    res.status(404).json({ error: 'not found' });
    return;
  }
  next();
}

export function createExpenseRouter(): Router {
  const router = express.Router();
  const read = [requireAuth, requireTenant(), noStaff] as const;
  const write = [requireAuth, requireTenant(), ownerOnly] as const;

  async function timezoneOf(req: Request, res: Response): Promise<string | null> {
    const business = await Business.findById(param(req, 'businessId')).select('timezone').lean();
    if (!business) {
      res.status(404).json({ error: 'business not found' });
      return null;
    }
    return business.timezone;
  }

  router.get('/:businessId/expenses', ...read, async (req, res) => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid query', fields: fieldErrors(parsed.error) });
      return;
    }
    const { month: m, page } = parsed.data;
    const businessId = param(req, 'businessId');
    const filter = m ? coveringFilter(businessId, m, m) : { businessId };

    const [rows, total, sum] = await Promise.all([
      Expense.find(filter)
        // Within a month the standing costs come first, then the rest newest first.
        .sort(m ? { recurring: -1, date: -1, _id: -1 } : { date: -1, _id: -1 })
        .skip((page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .lean(),
      Expense.countDocuments(filter),
      m
        ? Expense.aggregate<{ total: number }>([
            { $match: filter },
            { $group: { _id: null, total: { $sum: '$amountMinor' } } },
          ])
        : Promise.resolve(null),
    ]);

    const body: ExpenseList = {
      month: m ?? null,
      expenses: rows.map((row) => (m ? toOccurrence(row, m) : { ...toDto(row), occursOn: row.date })),
      totalMinor: sum ? (sum[0]?.total ?? 0) : null,
      page,
      pageSize: PAGE_SIZE,
      total,
    };
    res.json(body);
  });

  router.get('/:businessId/expenses/export.csv', ...read, async (req, res) => {
    const parsed = z.object({ month }).safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid query', fields: fieldErrors(parsed.error) });
      return;
    }
    const m = parsed.data.month;
    const businessId = param(req, 'businessId');
    const business = await Business.findById(businessId).select('slug').lean();
    if (!business) {
      res.status(404).json({ error: 'not found' });
      return;
    }

    const rows = (await Expense.find(coveringFilter(businessId, m, m)).lean())
      .map((row) => toOccurrence(row, m))
      .sort((a, b) => a.occursOn.localeCompare(b.occursOn) || a.id.localeCompare(b.id));

    const lines = [
      ['Date', 'Category', 'Amount (PKR)', 'Monthly', 'Ends', 'Note', 'Expense ID'].map(csvCell).join(','),
      ...rows.map((r) =>
        [
          r.occursOn,
          EXPENSE_CATEGORY_LABELS[r.category],
          (r.amountMinor / 100).toFixed(2),
          r.recurring ? 'yes' : '',
          r.endMonth ?? '',
          r.note,
          r.id,
        ]
          .map((v) => csvCell(v))
          .join(','),
      ),
    ];

    const name = `${business.slug || 'business'}-expenses-${m}.csv`.replace(/[^a-zA-Z0-9._-]/g, '-');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.setHeader('Cache-Control', 'no-store');
    // CRLF per RFC 4180, and a BOM so Excel reads "₨"/Urdu notes as UTF-8.
    res.send(`\uFEFF${lines.join('\r\n')}\r\n`);
  });

  router.post('/:businessId/expenses', ...write, async (req, res) => {
    const parsed = expenseBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid expense', fields: fieldErrors(parsed.error) });
      return;
    }
    const created = await Expense.create({
      ...parsed.data,
      businessId: param(req, 'businessId'),
      createdBy: getAuth(res).userId,
    });
    res.status(201).json({ expense: toDto(created.toObject()) });
  });

  router.put('/:businessId/expenses/:expenseId', ...write, async (req, res) => {
    const expenseId = param(req, 'expenseId');
    if (!mongoose.isValidObjectId(expenseId)) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    const parsed = expenseBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid expense', fields: fieldErrors(parsed.error) });
      return;
    }
    const updated = await Expense.findOneAndUpdate(
      { _id: expenseId, businessId: param(req, 'businessId') },
      // `month` is derived; set it here because update paths skip the validate hook.
      { $set: { ...parsed.data, month: parsed.data.date.slice(0, 7) } },
      { new: true, runValidators: true },
    ).lean();
    if (!updated) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.json({ expense: toDto(updated) });
  });

  router.delete('/:businessId/expenses/:expenseId', ...write, async (req, res) => {
    const expenseId = param(req, 'expenseId');
    if (!mongoose.isValidObjectId(expenseId)) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    const deleted = await Expense.deleteOne({ _id: expenseId, businessId: param(req, 'businessId') });
    if (deleted.deletedCount === 0) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    res.status(204).end();
  });

  router.get('/:businessId/analytics/profit', ...read, async (req, res) => {
    const parsed = profitQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid query', fields: fieldErrors(parsed.error) });
      return;
    }
    const timezone = await timezoneOf(req, res);
    if (!timezone) return;
    res.json(
      await buildProfit({
        businessId: param(req, 'businessId'),
        timezone,
        month: parsed.data.month ?? currentMonth(timezone),
        months: parsed.data.months,
      }),
    );
  });

  return router;
}
