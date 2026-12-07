import type { Redis } from 'ioredis';
import { Business } from '../models/Business.js';
import { logger } from '../lib/logger.js';
import { pushToOwners } from '../push/fcm.js';
import { missedMessagesPush } from '../push/customer-events.js';

/**
 * Messages the bot deliberately left unanswered because they arrived over an
 * hour late — the backlog WhatsApp delivers once a dropped session is linked
 * again (whatsapp/router.ts). The bot is right not to answer old history, but
 * the owner should know it is there: some of it is customers who gave up.
 *
 * Counted per session in Redis while the backlog arrives, and told once: the
 * first stale message starts a short timer, and when it fires the count so far
 * becomes one push. A replay of fifty messages is one notification, not fifty.
 */
export const MISSED_FLUSH_MS = 60_000;

const key = (sessionId: string) => `missed-inbound:${sessionId}`;

export async function countMissedMessage(redis: Redis, sessionId: string): Promise<void> {
  const count = await redis.incr(key(sessionId));
  if (count !== 1) return;
  // A backlog that is never flushed (the process died) must not count forever.
  await redis.expire(key(sessionId), 60 * 60);
  setTimeout(() => {
    flushMissedMessages(redis, sessionId).catch((err) =>
      logger.error({ err, sessionId }, 'could not report missed messages'),
    );
  }, MISSED_FLUSH_MS).unref();
}

/** Reads and clears the count, and pushes once if there was anything. Returns the count. */
export async function flushMissedMessages(redis: Redis, sessionId: string): Promise<number> {
  const result = await redis.multi().get(key(sessionId)).del(key(sessionId)).exec();
  const count = Number(result?.[0]?.[1] ?? 0);
  if (!count) return 0;
  const business = await Business.findOne({ 'whatsapp.sessionId': sessionId }).select('name').lean();
  if (!business) return count;
  await pushToOwners(String(business._id), missedMessagesPush({ businessName: business.name, count }));
  return count;
}
