import express, { type Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { getAuth, requireAuth, requireTenant } from '../auth/middleware.js';
import { fieldErrors, param } from '../http/params.js';
import { OwnerNotification } from '../models/OwnerNotification.js';

/**
 * The owner's notification inbox: every push Scalivo sent, kept for 90 days
 * (models/OwnerNotification.ts). Read state is per user, so it is always the
 * caller's own: one owner reading a notification leaves it unread for another.
 */

const DEFAULT_PAGE = 30;
const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'invalid id');

const listQuery = z.object({
  before: objectId.optional(),
  limit: z.coerce.number().int().min(1).max(100).default(DEFAULT_PAGE),
  unread: z.enum(['true', 'false', '1', '0']).optional(),
});

const readBody = z.union([
  z.object({ ids: z.array(objectId).min(1).max(200) }).strict(),
  z.object({ all: z.literal(true) }).strict(),
]);

export interface InboxNotification {
  id: string;
  kind: string | null;
  title: string;
  body: string;
  channel: string;
  route: string | null;
  bookingId: string | null;
  clientId: string | null;
  startsAt: string | null;
  createdAt: string;
  read: boolean;
}

export interface InboxPage {
  notifications: InboxNotification[];
  /** Pass as `before` for the next page; null when this is the last one. */
  nextBefore: string | null;
  unread: number;
}

function unreadCount(businessId: string, userId: string): Promise<number> {
  return OwnerNotification.countDocuments({ businessId, readBy: { $ne: userId } }).maxTimeMS(5000);
}

export function createInboxRouter(): Router {
  const router = express.Router();
  const guard = [requireAuth, requireTenant()] as const;

  router.get('/:businessId/notifications', ...guard, async (req, res) => {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid query', fields: fieldErrors(parsed.error) });
      return;
    }
    const { before, limit, unread } = parsed.data;
    const businessId = param(req, 'businessId');
    const { userId } = getAuth(res);

    const filter: Record<string, unknown> = { businessId };
    if (before) filter._id = { $lt: new mongoose.Types.ObjectId(before) };
    if (unread === 'true' || unread === '1') filter.readBy = { $ne: userId };

    const [rows, count] = await Promise.all([
      OwnerNotification.find(filter).sort({ _id: -1 }).limit(limit + 1).lean().maxTimeMS(5000),
      unreadCount(businessId, userId),
    ]);
    const page = rows.slice(0, limit);

    res.json({
      notifications: page.map((row) => ({
        id: String(row._id),
        kind: row.kind ?? null,
        title: row.title,
        body: row.body,
        channel: row.channel,
        route: row.route ?? null,
        bookingId: row.bookingId ?? null,
        clientId: row.clientId ?? null,
        startsAt: row.startsAt ? row.startsAt.toISOString() : null,
        createdAt: (row.createdAt ?? row._id.getTimestamp()).toISOString(),
        read: row.readBy.includes(userId),
      })),
      nextBefore: rows.length > limit ? String(page[page.length - 1]!._id) : null,
      unread: count,
    } satisfies InboxPage);
  });

  router.get('/:businessId/notifications/unread-count', ...guard, async (req, res) => {
    res.json({ unread: await unreadCount(param(req, 'businessId'), getAuth(res).userId) });
  });

  router.post('/:businessId/notifications/read', ...guard, express.json(), async (req, res) => {
    const parsed = readBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'send ids or all: true', fields: fieldErrors(parsed.error) });
      return;
    }
    const businessId = param(req, 'businessId');
    const { userId } = getAuth(res);
    // businessId in the filter: an id from another business is silently not matched.
    const filter: Record<string, unknown> = { businessId, readBy: { $ne: userId } };
    if ('ids' in parsed.data) filter._id = { $in: parsed.data.ids.map((id) => new mongoose.Types.ObjectId(id)) };

    const result = await OwnerNotification.updateMany(filter, { $addToSet: { readBy: userId } });
    res.json({ updated: result.modifiedCount, unread: await unreadCount(businessId, userId) });
  });

  return router;
}
