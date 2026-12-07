import type { Redis } from 'ioredis';
import type { SessionStatus } from '@scalivo/shared';
import { Business } from '../models/Business.js';
import type { MessagingProvider } from '@scalivo/shared';
import { pushToOwners } from '../push/fcm.js';
import { numberChangedPush, sessionDownPush, sessionRestoredPush } from '../push/customer-events.js';
import { logger } from '../lib/logger.js';

/**
 * Telling the owner their WhatsApp is down.
 *
 * **Never over WhatsApp.** That is the channel that just broke; a message sent
 * through it either fails or, worse, silently succeeds into a session nobody is
 * reading. The escalation ladder is deliberately out-of-band.
 *
 * The ladder, in order: FCM push → email → the dashboard banner. The banner is
 * not really a tier — it is always true, because the app polls
 * `/businesses/:id/whatsapp` and reads the same status this writes. It is the
 * floor under the other two.
 */

/**
 * An outage that lasts an afternoon must not push every 30 seconds.
 *
 * This is the difference between an alert someone acts on and one they swipe
 * away. The reconcile job runs every 5 minutes and would otherwise re-alarm on
 * every pass, since the condition is still true.
 */
const ALERT_COOLDOWN_SECONDS = 30 * 60;

const cooldownKey = (businessId: string) => `alert:session:${businessId}`;

export interface SessionAlert {
  businessId: string;
  businessName: string;
  status: SessionStatus;
  /** Messages stuck behind the outage — makes the cost concrete for the owner. */
  queuedMessages: number;
}

export async function raiseSessionAlarm(redis: Redis, alert: SessionAlert): Promise<void> {
  // SET NX is the cooldown: the first alarm wins, later ones are no-ops until
  // it expires. Doing this in Redis rather than a timestamp comparison keeps it
  // correct when two workers observe the same drop at once.
  const first = await redis.set(cooldownKey(alert.businessId), '1', 'EX', ALERT_COOLDOWN_SECONDS, 'NX');
  if (first !== 'OK') return;

  logger.error(
    { businessId: alert.businessId, status: alert.status, queued: alert.queuedMessages },
    'SESSION DOWN — customers cannot book',
  );

  await Business.updateOne(
    { _id: alert.businessId },
    { $set: { 'whatsapp.lastAlertAt': new Date() } },
  );

  // Tier 1 — push. Returns 0 when nothing reached a device.
  const delivered = await pushToOwners(
    alert.businessId,
    sessionDownPush({ businessName: alert.businessName, status: alert.status, queuedMessages: alert.queuedMessages }),
  );

  if (delivered > 0) return;

  // Tier 2 — email. No provider is configured yet, and pretending otherwise
  // would be worse than saying so: this logs at error level so the gap is
  // visible in exactly the situation where it matters.
  logger.error(
    { businessId: alert.businessId },
    'push reached no devices and no email provider is configured — ' +
      'the dashboard banner is the only remaining signal',
  );
}

/** Recovery clears the cooldown, so a second outage alerts immediately. */
export async function clearSessionAlarm(redis: Redis, businessId: string): Promise<void> {
  await redis.del(cooldownKey(businessId));
}

/**
 * "WhatsApp is back", once per outage the owner was told about.
 *
 * Claimed with a conditional write — the alarm is newer than the last
 * all-clear — so the webhook and the reconcile pass seeing the same recovery
 * send one push between them. An outage nobody was alarmed about (the owner
 * re-linking on purpose) gets no all-clear either.
 */
export async function announceRecovery(businessId: string, businessName: string, now = new Date()): Promise<boolean> {
  const claimed = await Business.updateOne(
    {
      _id: businessId,
      'whatsapp.lastAlertAt': { $ne: null },
      $expr: { $lt: [{ $ifNull: ['$whatsapp.alarmClearedAt', new Date(0)] }, '$whatsapp.lastAlertAt'] },
    },
    { $set: { 'whatsapp.alarmClearedAt': now } },
  );
  if (claimed.modifiedCount === 0) return false;
  await pushToOwners(businessId, sessionRestoredPush({ businessName }));
  return true;
}

/**
 * After a re-link the session may be a different phone. Checked only on a
 * recovery the owner was alarmed about, so the gateway round trip stays off
 * the everyday ready path (onboarding/provision.ts connectedPhone). A gateway
 * that cannot say is not an error: the cached number simply stays.
 */
export async function checkNumberChange(
  provider: MessagingProvider,
  businessId: string,
  businessName: string,
): Promise<void> {
  const business = await Business.findById(businessId).select('whatsapp.sessionId whatsapp.phone').lean();
  const sessionId = business?.whatsapp?.sessionId;
  if (!sessionId) return;
  let phone: string | null;
  try {
    phone = await provider.getSessionPhone(sessionId);
  } catch (err) {
    logger.warn({ err, businessId }, 'could not read the linked number after recovery');
    return;
  }
  const previous = business.whatsapp?.phone ?? null;
  if (!phone || phone === previous) return;
  await Business.updateOne({ _id: businessId }, { $set: { 'whatsapp.phone': phone } });
  if (previous) {
    logger.warn({ businessId }, 'linked WhatsApp number changed');
    await pushToOwners(businessId, numberChangedPush({ businessName, from: previous, to: phone }));
  }
}
