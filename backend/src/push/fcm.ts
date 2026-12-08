import { readFileSync } from 'node:fs';
import { type App, cert, initializeApp } from 'firebase-admin/app';
import { type BatchResponse, getMessaging } from 'firebase-admin/messaging';
import { env } from '../config/env.js';
import { User } from '../models/User.js';
import { OwnerNotification } from '../models/OwnerNotification.js';
import { logger } from '../lib/logger.js';

/**
 * Push notifications to the owner's phone.
 *
 * Two things worth knowing before reading further:
 *
 * 1. **This needs a SERVICE ACCOUNT key, not `google-services.json`.** The app's
 *    config file identifies the client; sending requires a server credential
 *    from Firebase Console → Project Settings → Service accounts → Generate new
 *    private key. Without it every call here degrades to a log line rather than
 *    throwing, so the rest of Session Health works and lights up when the
 *    credential appears.
 *
 * 2. **The channel id is not cosmetic.** Android lets a person mute a channel,
 *    not a notification. Bookings and outage alerts are separate channels so an
 *    owner can silence the 11pm booking ping and still be unable to silence
 *    "WhatsApp is down". See app/lib/push/push_service.dart.
 */

export const PUSH_CHANNEL = {
  BOOKINGS: 'scalivo.bookings',
  SESSION_HEALTH: 'scalivo.session_health',
  /**
   * The agent's briefings (SPEC §11). A third channel for the same reason there
   * is a second one: an owner who does not want a summary every morning must be
   * able to silence that WITHOUT silencing the outage alarm. One channel for both
   * would make the daily briefing the thing that hides "customers cannot book".
   */
  BRIEFING: 'scalivo.briefings',
  /**
   * Scalivo's own messages to the owner: renewal reminders (billing/renewals.ts).
   * Its own channel because it is neither a booking nor an alarm, and an owner
   * who silences the daily summary must still hear that a payment is due.
   */
  ACCOUNT: 'scalivo.account',
} as const;

let app: App | null = null;
let initialised = false;

/**
 * Absent credentials are a configuration state, not an error — so this reports
 * once and then stays quiet rather than logging on every alert.
 */
function firebase(): App | null {
  if (initialised) return app;
  initialised = true;

  const raw = env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw) {
    logger.warn(
      'FIREBASE_SERVICE_ACCOUNT is not set — push notifications will be logged, not sent. ' +
        'Generate a service account key in Firebase Console → Project Settings → Service accounts.',
    );
    return null;
  }

  try {
    // Accepts either the JSON itself or a path to it: the JSON suits a hosted
    // env var, the path suits a local file that must never reach git.
    const json = raw.trimStart().startsWith('{') ? raw : readFileSync(raw, 'utf8');
    app = initializeApp({ credential: cert(JSON.parse(json)) });
    logger.info('firebase admin initialised — push notifications are live');
    return app;
  } catch (err) {
    logger.error({ err }, 'could not initialise firebase admin — push will be logged, not sent');
    return null;
  }
}

export type PushChannel = (typeof PUSH_CHANNEL)[keyof typeof PUSH_CHANNEL];

export interface PushMessage {
  title: string;
  body: string;
  channel: PushChannel;
  /** Where tapping the notification should land the owner, e.g. '/qr'. Must be in the app's kPushRoutes. */
  route?: string;
  /** What happened, e.g. 'booking.cancelled'. Lets the app react (refresh, reschedule reminders). */
  kind?: string;
  /** Sent in data so the app can open the exact appointment or customer. */
  bookingId?: string;
  clientId?: string;
  /** For a briefing push: which briefing it was, so opening it from the notification is credited exactly. */
  briefingId?: string;
  /** ISO instant of the appointment, so the app can open the right calendar day without a lookup. */
  startsAt?: Date;
  /**
   * Notifications with the same key replace each other on the device (Android
   * `tag`, iOS `apns-collapse-id`) instead of stacking: "WhatsApp disconnected"
   * every 30 minutes should be one notification, not six.
   */
  collapseKey?: string;
  /** How long FCM keeps trying an offline device. A "new booking" ping that lands two days late is noise. */
  ttlSeconds?: number;
}

/** Defaults per channel when a message sets no TTL. */
const TTL_SECONDS: Record<PushChannel, number> = {
  [PUSH_CHANNEL.SESSION_HEALTH]: 2 * 60 * 60,
  [PUSH_CHANNEL.BOOKINGS]: 24 * 60 * 60,
  [PUSH_CHANNEL.BRIEFING]: 12 * 60 * 60,
  [PUSH_CHANNEL.ACCOUNT]: 3 * 24 * 60 * 60,
};

/** FCM data values must be strings; absent fields are left out rather than sent empty. */
function dataFor(businessId: string, message: PushMessage): Record<string, string> {
  return {
    route: message.route ?? '/',
    channel: message.channel,
    businessId,
    ...(message.kind && { kind: message.kind }),
    ...(message.bookingId && { bookingId: message.bookingId }),
    ...(message.clientId && { clientId: message.clientId }),
    ...(message.briefingId && { briefingId: message.briefingId }),
    ...(message.startsAt && { startsAt: message.startsAt.toISOString() }),
  };
}

/**
 * Push to every device belonging to a business's owners.
 *
 * Returns how many devices accepted it. Zero is meaningful to the caller: it is
 * the signal to escalate to the next tier, because nothing reached anybody.
 *
 * Every call is also kept in the owner's inbox (models/OwnerNotification.ts),
 * whether or not any device was reached.
 *
 * Never throws. Most callers claim the event first (so it is sent once) and push
 * second; a throw there would lose the push and, in a batch job, the rest of the
 * batch. A failure is logged and reported as zero devices reached.
 */
export async function pushToOwners(businessId: string, message: PushMessage): Promise<number> {
  // The inbox copy and the push run side by side: an owner with no phone
  // registered, or a server with no Firebase credential, still finds it in the
  // inbox, and a slow or failing write never delays the push.
  const [, reached] = await Promise.all([store(businessId, message), deliver(businessId, message)]);
  return reached;
}

async function deliver(businessId: string, message: PushMessage): Promise<number> {
  try {
    return await send(businessId, message);
  } catch (err) {
    logger.error({ err, businessId, kind: message.kind, channel: message.channel }, 'push failed');
    return 0;
  }
}

/** Keep the notification for the in-app inbox. Never throws: a lost inbox row must not cost the push. */
async function store(businessId: string, message: PushMessage): Promise<void> {
  try {
    await OwnerNotification.create({
      businessId,
      kind: message.kind ?? null,
      title: message.title,
      body: message.body,
      channel: message.channel,
      route: message.route ?? null,
      bookingId: message.bookingId ?? null,
      clientId: message.clientId ?? null,
      startsAt: message.startsAt ?? null,
    });
  } catch (err) {
    logger.error({ err, businessId, kind: message.kind }, 'could not store notification for the inbox');
  }
}

async function send(businessId: string, message: PushMessage): Promise<number> {
  const owners = await User.find(
    { businessIds: businessId, role: 'owner' },
    { fcmTokens: { $slice: 20 } },
  )
    .limit(100)
    .lean()
    .maxTimeMS(5000);
  const tokens = [...new Set(owners.flatMap((owner) => owner.fcmTokens))].slice(0, 500);

  if (tokens.length === 0) {
    logger.warn({ businessId, kind: message.kind }, 'no registered devices to push to');
    return 0;
  }

  const fb = firebase();
  if (!fb) {
    logger.warn(
      { businessId, channel: message.channel, kind: message.kind, devices: tokens.length },
      '[push not configured] would send',
    );
    return 0;
  }

  const urgent = message.channel === PUSH_CHANNEL.SESSION_HEALTH;
  const ttlSeconds = message.ttlSeconds ?? TTL_SECONDS[message.channel];
  const response = await getMessaging(fb).sendEachForMulticast({
    tokens,
    notification: { title: message.title, body: message.body },
    // The route travels in DATA, not in the notification: notification fields
    // are dropped when the app is foregrounded, and this must work either way.
    data: dataFor(businessId, message),
    android: {
      // A session-down alert that waits for the next maintenance window is
      // useless; a booking ping that wakes someone at 11pm is rude.
      priority: urgent ? 'high' : 'normal',
      ttl: ttlSeconds * 1000,
      ...(message.collapseKey && { collapseKey: message.collapseKey }),
      notification: { channelId: message.channel, ...(message.collapseKey && { tag: message.collapseKey }) },
    },
    apns: {
      headers: {
        'apns-expiration': String(Math.floor(Date.now() / 1000) + ttlSeconds),
        ...(message.collapseKey && { 'apns-collapse-id': message.collapseKey.slice(0, 64) }),
      },
      // iOS has no channels, so urgency is per-message. Omit `sound` entirely for
      // everything else rather than sending it as undefined — a silent push is the point.
      payload: { aps: urgent ? { sound: 'default' } : {} },
    },
  });

  const failed = response.responses.filter((r) => !r.success && !isUnregistered(r.error));
  if (failed.length) {
    logger.warn(
      { businessId, kind: message.kind, failed: failed.length, codes: [...new Set(failed.map((r) => r.error?.code))] },
      'push partly failed',
    );
  }
  await pruneDeadTokens(businessId, tokens, response);
  return response.successCount;
}

/**
 * Drop tokens Firebase says are gone.
 *
 * Tokens rotate silently when an app is reinstalled or restored to a new phone.
 * Left in place they accumulate, and every alert then reports partial failure
 * against devices that no longer exist — which is exactly the noise that trains
 * someone to ignore a real one.
 */
async function pruneDeadTokens(
  businessId: string,
  tokens: string[],
  response: BatchResponse,
): Promise<void> {
  const dead = response.responses
    .map((r, i) => (!r.success && isUnregistered(r.error) ? tokens[i]! : null))
    .filter((t): t is string => t !== null);

  if (dead.length === 0) return;

  await User.updateMany(
    { businessIds: businessId, role: 'owner', fcmTokens: { $in: dead } },
    { $pull: { fcmTokens: { $in: dead } } },
    { maxTimeMS: 5000 },
  );
  logger.info({ count: dead.length }, 'pruned dead device tokens');
}

function isUnregistered(error: { code?: string } | undefined): boolean {
  return (
    error?.code === 'messaging/registration-token-not-registered' ||
    error?.code === 'messaging/invalid-registration-token'
  );
}
