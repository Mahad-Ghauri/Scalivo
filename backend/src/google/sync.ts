import { PLAN_FEATURE, planIncludes } from '@scalivo/shared';
import { Business } from '../models/Business.js';
import { GoogleCalendarConnection } from '../models/GoogleCalendarConnection.js';
import { logger } from '../lib/logger.js';
import { GoogleApiError, GoogleAuthRevoked } from './api.js';
import { googleConfig } from './config.js';
import { syncCalendarInbound } from './inbound.js';
import { syncOutbound } from './outbound.js';
import { accessTokenFor, markReconnect } from './tokens.js';

/** Google busy time is polled this often; outbound changes go every job tick (a minute). */
export const INBOUND_EVERY_MS = 5 * 60_000;

/**
 * One business at a time, in this process. The job and a "Sync now" tap must
 * not run the same connection concurrently: both would page the same events
 * and race on the sync token. SINGLE INSTANCE, like every other job here.
 */
const running = new Set<string>();

export interface SyncSummary {
  ok: boolean;
  skipped?: 'busy' | 'not_connected' | 'not_configured' | 'plan' | 'reconnect';
  inbound?: { changed: number; conflicts: number };
  outbound?: { written: number; deleted: number; failed: number };
  error?: string;
}

export async function syncConnection(
  businessId: string,
  options: { inbound?: boolean; now?: Date } = {},
): Promise<SyncSummary> {
  if (!googleConfig()) return { ok: false, skipped: 'not_configured' };
  if (running.has(businessId)) return { ok: false, skipped: 'busy' };
  running.add(businessId);
  const now = options.now ?? new Date();
  try {
    const connection = await GoogleCalendarConnection.findOne({ businessId });
    if (!connection) return { ok: false, skipped: 'not_connected' };
    if (connection.status !== 'active') return { ok: false, skipped: 'reconnect' };
    const business = await Business.findById(businessId).select('name timezone plan trialEndsAt').lean();
    if (!business) return { ok: false, skipped: 'not_connected' };
    // Lapsed to a plan without it: everything already mirrored stays, nothing new moves.
    if (!planIncludes({ plan: business.plan ?? null, trialEndsAt: business.trialEndsAt ?? null }, PLAN_FEATURE.CALENDAR_FEED, now))
      return { ok: false, skipped: 'plan' };
    if (connection.calendars.length === 0) {
      await GoogleCalendarConnection.updateOne({ _id: connection._id }, { $set: { lastSyncAt: now, lastSyncOk: true, lastError: null } });
      return { ok: true };
    }

    const timezone = business.timezone ?? 'Asia/Karachi';
    const summary: SyncSummary = { ok: true };
    try {
      const token = await accessTokenFor(
        { businessId, refreshTokenSealed: connection.refreshTokenSealed },
        now.getTime(),
      );
      const inbound =
        options.inbound ?? (!connection.lastSyncAt || now.getTime() - connection.lastSyncAt.getTime() >= INBOUND_EVERY_MS);
      if (inbound) {
        summary.inbound = { changed: 0, conflicts: 0 };
        for (const calendar of connection.calendars) {
          const result = await syncCalendarInbound(connection._id, businessId, timezone, calendar, token, now);
          summary.inbound.changed += result.changed;
          summary.inbound.conflicts += result.conflicts;
        }
      }
      const outbound = await syncOutbound(
        {
          _id: connection._id,
          businessId,
          includePhone: connection.includePhone,
          outboundCursor: connection.outboundCursor ?? null,
          outboundFullAt: connection.outboundFullAt ?? null,
          calendars: connection.calendars,
        },
        timezone,
        business.name,
        token,
        now,
      );
      summary.outbound = { written: outbound.written, deleted: outbound.deleted, failed: outbound.failed };
      await GoogleCalendarConnection.updateOne(
        { _id: connection._id },
        {
          $set: {
            ...(inbound && { lastSyncAt: now }),
            lastSyncOk: outbound.failed === 0,
            lastError: outbound.failed === 0 ? null : `${outbound.failed} appointment(s) could not be written to Google yet; retrying.`,
          },
        },
      );
      return summary;
    } catch (err) {
      if (err instanceof GoogleAuthRevoked || (err instanceof GoogleApiError && err.status === 401)) {
        if (!(err instanceof GoogleAuthRevoked))
          await markReconnect(businessId, 'Google stopped accepting Scalivo’s access. Connect again.');
        return { ok: false, skipped: 'reconnect' };
      }
      const message =
        err instanceof GoogleApiError && err.status === 404
          ? 'A mapped Google calendar no longer exists or is no longer shared. Check the mapping.'
          : 'Google Calendar could not be reached. Retrying.';
      logger.warn({ err, businessId }, 'google calendar sync failed');
      await GoogleCalendarConnection.updateOne(
        { _id: connection._id },
        { $set: { lastSyncAt: now, lastSyncOk: false, lastError: message } },
      );
      return { ok: false, error: message };
    }
  } finally {
    running.delete(businessId);
  }
}

/** One job tick: every active connection, outbound always, inbound when due. */
export async function runGoogleSyncPass(now = new Date()): Promise<number> {
  if (!googleConfig()) return 0;
  const connections = await GoogleCalendarConnection.find({ status: 'active' }).select('businessId').limit(5000).lean();
  let synced = 0;
  for (const { businessId } of connections) {
    const result = await syncConnection(businessId, { now });
    if (result.ok) synced++;
  }
  return synced;
}

let timer: NodeJS.Timeout | null = null;

/** Every minute, SINGLE INSTANCE. A no-op without GOOGLE_* configuration. */
export function startGoogleCalendarJob(): void {
  if (timer || !googleConfig()) return;
  let busy = false;
  timer = setInterval(() => {
    if (busy) return;
    busy = true;
    runGoogleSyncPass()
      .catch((err) => logger.error({ err }, 'google calendar sync pass failed'))
      .finally(() => {
        busy = false;
      });
  }, 60_000);
  timer.unref();
}
