import express, { type Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { PLAN_FEATURE } from '@scalivo/shared';
import { getAuth, requireAuth, requireTenant } from '../auth/middleware.js';
import { requireFeature } from '../billing/plan.js';
import { configureBooking } from '../bookings/configuration.js';
import { env } from '../config/env.js';
import { fieldErrors, param } from '../http/params.js';
import { logger } from '../lib/logger.js';
import { BlockedTime } from '../models/BlockedTime.js';
import { Booking } from '../models/Booking.js';
import { GoogleCalendarConnection } from '../models/GoogleCalendarConnection.js';
import { GoogleEventLink } from '../models/GoogleEventLink.js';
import { Staff } from '../models/Staff.js';
import { User } from '../models/User.js';
import {
  GoogleApiError,
  GoogleAuthRevoked,
  authorizationUrl,
  deleteEvent,
  exchangeCode,
  listCalendars,
  revokeToken,
  type GoogleCalendarListEntry,
} from './api.js';
import { GOOGLE_SCOPES, googleConfig } from './config.js';
import { open, seal } from './seal.js';
import { signState, verifyState } from './state.js';
import { syncConnection } from './sync.js';
import { accessTokenFor, forgetAccessToken } from './tokens.js';

/**
 * Google Calendar two-way sync over HTTP (plan 3.6).
 *
 * Owner-only: requireTenant already refuses staff logins, and connecting is
 * refused to admins too — the Google account belongs to the business, and the
 * callback is bound to the owner who started it.
 */

const NOT_CONFIGURED = { error: 'Google Calendar sync is not set up on this server yet.', reason: 'not_configured' };

const mappingBody = z.object({
  calendars: z
    .array(
      z.object({
        calendarId: z.string().trim().min(1).max(1024),
        staffId: z
          .string()
          .regex(/^[a-f\d]{24}$/i)
          .nullable(),
      }),
    )
    .max(50),
  includePhone: z.boolean().optional(),
});

/** Statuses Scalivo can write appointments into. A reader-only calendar can still block time. */
const writable = (entry: GoogleCalendarListEntry) => entry.accessRole === 'owner' || entry.accessRole === 'writer';

/** Google sign-in failures mean the owner must reconnect; anything else is "try again". */
function googleFailure(res: express.Response, err: unknown): void {
  if (err instanceof GoogleAuthRevoked) {
    res.status(409).json({ error: 'Google stopped accepting Scalivo’s access. Connect again.', reason: 'reconnect' });
    return;
  }
  logger.warn({ err }, 'google calendar request failed');
  res.status(502).json({ error: 'Google Calendar could not be reached. Try again.' });
}

/** Deleting this calendar's mirrored blocks goes through the booking fence, like every block write. */
async function removeGoogleBlocks(businessId: string, calendarIds?: string[]): Promise<void> {
  await configureBooking(businessId, (session) =>
    BlockedTime.deleteMany(
      { businessId, source: 'google', ...(calendarIds && { externalCalendarId: { $in: calendarIds } }) },
      { session },
    ),
  );
}

export function createGoogleCalendarRouter(): Router {
  const router = express.Router();
  const guard = [requireAuth, requireTenant()];
  const json = express.json({ limit: '32kb' });

  router.get('/:businessId/google-calendar', ...guard, async (req, res) => {
    const businessId = param(req, 'businessId');
    const [connection, staff] = await Promise.all([
      GoogleCalendarConnection.findOne({ businessId }).lean(),
      Staff.find({ businessId, active: true }).select('_id name').sort({ name: 1 }).lean(),
    ]);
    let available: { id: string; summary: string; primary: boolean; writable: boolean }[] | null = null;
    let availableError: string | null = null;
    if (connection && connection.status === 'active' && googleConfig()) {
      try {
        const token = await accessTokenFor({ businessId, refreshTokenSealed: connection.refreshTokenSealed });
        available = (await listCalendars(token)).map((c) => ({
          id: c.id,
          summary: c.summary,
          primary: !!c.primary,
          writable: writable(c),
        }));
      } catch (err) {
        availableError =
          err instanceof GoogleAuthRevoked
            ? 'Google stopped accepting Scalivo’s access. Connect again.'
            : 'Google Calendar could not be reached, so its calendars are not listed.';
      }
    }
    // Re-read: listing may have just marked the connection for reconnecting.
    const status = connection
      ? ((await GoogleCalendarConnection.findById(connection._id).select('status lastError').lean()) ?? connection)
      : null;
    res.json({
      configured: !!googleConfig(),
      connection: connection
        ? {
            accountEmail: connection.accountEmail ?? null,
            status: status?.status ?? connection.status,
            includePhone: !!connection.includePhone,
            lastSyncAt: connection.lastSyncAt ?? null,
            lastSyncOk: connection.lastSyncOk ?? null,
            lastError: status?.lastError ?? connection.lastError ?? null,
            calendars: connection.calendars.map((c) => ({
              calendarId: c.calendarId,
              summary: c.summary ?? '',
              staffId: c.staffId ?? null,
              writable: c.writable !== false,
              lastSyncedAt: c.lastSyncedAt ?? null,
            })),
          }
        : null,
      available,
      availableError,
      staff: staff.map((s) => ({ id: String(s._id), name: s.name })),
    });
  });

  router.post(
    '/:businessId/google-calendar/connect',
    ...guard,
    requireFeature(PLAN_FEATURE.CALENDAR_FEED),
    async (req, res) => {
      const config = googleConfig();
      if (!config) {
        res.status(503).json(NOT_CONFIGURED);
        return;
      }
      const auth = getAuth(res);
      if (auth.role !== 'owner') {
        res.status(403).json({ error: 'Only the business owner can connect Google Calendar.' });
        return;
      }
      const state = signState({ businessId: param(req, 'businessId'), userId: auth.userId });
      res.json({ url: authorizationUrl(config, state) });
    },
  );

  router.put('/:businessId/google-calendar', ...guard, json, async (req, res) => {
    const parsed = mappingBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid mapping', fields: fieldErrors(parsed.error) });
      return;
    }
    const businessId = param(req, 'businessId');
    const { calendars, includePhone } = parsed.data;

    const staffIds = calendars.map((c) => c.staffId);
    if (new Set(staffIds).size !== staffIds.length) {
      res.status(400).json({ error: 'Each staff member, and the whole business, can have only one Google calendar.' });
      return;
    }
    const calendarIds = calendars.map((c) => c.calendarId);
    if (new Set(calendarIds).size !== calendarIds.length) {
      res.status(400).json({ error: 'A Google calendar can be linked to only one staff member.' });
      return;
    }
    const named = staffIds.filter((id): id is string => !!id);
    if (named.length && (await Staff.countDocuments({ _id: { $in: named }, businessId, active: true })) !== named.length) {
      res.status(400).json({ error: 'Choose active staff members in this business.' });
      return;
    }

    const connection = await GoogleCalendarConnection.findOne({ businessId });
    if (!connection) {
      res.status(404).json({ error: 'Connect Google Calendar first.' });
      return;
    }
    if (!googleConfig()) {
      res.status(503).json(NOT_CONFIGURED);
      return;
    }

    let entries: GoogleCalendarListEntry[] = [];
    if (calendars.length) {
      try {
        entries = await listCalendars(await accessTokenFor({ businessId, refreshTokenSealed: connection.refreshTokenSealed }));
      } catch (err) {
        googleFailure(res, err);
        return;
      }
    }
    const byId = new Map(entries.map((e) => [e.id, e]));
    const missing = calendarIds.filter((id) => !byId.has(id));
    if (missing.length) {
      res.status(400).json({ error: 'That Google calendar is not in the connected account.' });
      return;
    }

    const before = new Map(connection.calendars.map((c) => [c.calendarId, c]));
    const next = calendars.map(({ calendarId, staffId }) => {
      const old = before.get(calendarId);
      const same = old && (old.staffId ?? null) === staffId;
      return {
        calendarId,
        summary: byId.get(calendarId)!.summary,
        staffId,
        writable: writable(byId.get(calendarId)!),
        // Unchanged mappings keep their sync position; a new or re-pointed one starts fresh.
        syncToken: same ? (old.syncToken ?? null) : null,
        fullSyncAt: same ? (old.fullSyncAt ?? null) : null,
        lastSyncedAt: same ? (old.lastSyncedAt ?? null) : null,
      };
    });
    const stale = connection.calendars
      .filter((c) => {
        const kept = next.find((n) => n.calendarId === c.calendarId);
        return !kept || kept.staffId !== (c.staffId ?? null);
      })
      .map((c) => c.calendarId);
    if (stale.length) await removeGoogleBlocks(businessId, stale);

    await GoogleCalendarConnection.updateOne(
      { _id: connection._id },
      {
        $set: {
          calendars: next,
          ...(includePhone !== undefined && { includePhone }),
          // Picked up by the next job tick (within a minute): blocks re-read,
          // every appointment re-checked against the new targets.
          lastSyncAt: null,
          outboundFullAt: null,
        },
      },
    );
    res.json({ ok: true });
  });

  router.post('/:businessId/google-calendar/sync', ...guard, async (req, res) => {
    const businessId = param(req, 'businessId');
    if (!googleConfig()) {
      res.status(503).json(NOT_CONFIGURED);
      return;
    }
    const result = await syncConnection(businessId, { inbound: true });
    if (result.skipped === 'not_connected') {
      res.status(404).json({ error: 'Connect Google Calendar first.' });
      return;
    }
    if (result.skipped === 'plan') {
      res.status(402).json({ error: 'Google Calendar sync is part of the Pro plan. Upgrade to use it.', reason: 'plan_required' });
      return;
    }
    if (result.skipped === 'reconnect') {
      res.status(409).json({ error: 'Google stopped accepting Scalivo’s access. Connect again.', reason: 'reconnect' });
      return;
    }
    if (result.skipped === 'busy') {
      res.status(202).json({ ok: true, busy: true });
      return;
    }
    res.status(result.ok ? 200 : 502).json(result);
  });

  router.delete('/:businessId/google-calendar', ...guard, async (req, res) => {
    const businessId = param(req, 'businessId');
    const connection = await GoogleCalendarConnection.findOne({ businessId });
    if (!connection) {
      res.status(204).end();
      return;
    }
    await disconnect(connection);
    res.status(204).end();
  });

  return router;
}

/**
 * Stop syncing and leave nothing of Google behind: upcoming mirrored events are
 * deleted from Google (best effort, while the token still works), the token is
 * revoked, and every Google-sourced block is removed so those times can be
 * booked again.
 */
export async function disconnect(
  connection: InstanceType<typeof GoogleCalendarConnection>,
  now = new Date(),
): Promise<void> {
  const businessId = connection.businessId;
  const refreshToken = open(connection.refreshTokenSealed);
  if (googleConfig() && connection.status === 'active') {
    try {
      const token = await accessTokenFor({ businessId, refreshTokenSealed: connection.refreshTokenSealed });
      const links = await GoogleEventLink.find({ businessId, eventId: { $ne: null } }).limit(1000).lean();
      const upcoming = new Set(
        (
          await Booking.find({ businessId, _id: { $in: links.map((l) => l.bookingId) }, startsAt: { $gte: now } })
            .select('_id')
            .lean()
        ).map((b) => String(b._id)),
      );
      const doomed = links.filter((l) => upcoming.has(l.bookingId)).slice(0, 200);
      for (let i = 0; i < doomed.length; i += 10) {
        await Promise.all(
          doomed.slice(i, i + 10).map((l) => deleteEvent(token, l.calendarId!, l.eventId!).catch(() => undefined)),
        );
      }
    } catch (err) {
      logger.warn({ err, businessId }, 'could not remove scalivo events from google on disconnect');
    }
  }
  if (refreshToken) await revokeToken(refreshToken);
  forgetAccessToken(businessId);
  await removeGoogleBlocks(businessId);
  await Promise.all([
    GoogleEventLink.deleteMany({ businessId }),
    GoogleCalendarConnection.deleteOne({ _id: connection._id }),
  ]);
  logger.info({ businessId }, 'google calendar disconnected');
}

type CallbackResult = 'connected' | 'denied' | 'expired' | 'scope' | 'unavailable' | 'error';

/**
 * Where Google sends the owner's browser back. It carries no Scalivo session —
 * the signed state is the only proof of who started this — so the answer is
 * always a redirect to the web page that tells them to return to the app, with
 * nothing but an outcome word in the URL.
 */
export function createGoogleCalendarCallbackRouter(): Router {
  const router = express.Router();
  const query = z.object({
    state: z.string().max(2048).optional(),
    code: z.string().max(2048).optional(),
    error: z.string().max(200).optional(),
    scope: z.string().max(4096).optional(),
  });

  router.get('/google-calendar/callback', async (req, res) => {
    const done = (result: CallbackResult) =>
      res.redirect(303, `${env.WEB_URL.replace(/\/+$/, '')}/google-calendar/connected?result=${result}`);

    const config = googleConfig();
    if (!config) return void done('unavailable');
    const parsed = query.safeParse(req.query);
    const state = parsed.success && parsed.data.state ? verifyState(parsed.data.state) : null;
    if (!parsed.success || !state) return void done('expired');
    if (parsed.data.error) return void done('denied');
    if (!parsed.data.code) return void done('error');

    // The owner still owns the business — access may have changed in ten minutes.
    if (!mongoose.isValidObjectId(state.userId)) return void done('error');
    const owner = await User.findOne({
      _id: state.userId,
      role: 'owner',
      businessIds: state.businessId,
      disabled: null,
    })
      .select('_id')
      .lean();
    if (!owner) return void done('error');

    try {
      const tokens = await exchangeCode(config, parsed.data.code);
      const granted = new Set((tokens.scope ?? parsed.data.scope ?? '').split(/\s+/));
      if (!GOOGLE_SCOPES.every((s) => granted.has(s))) {
        // The owner unticked a permission on the consent screen: nothing works without both.
        await revokeToken(tokens.refresh_token ?? tokens.access_token);
        return void done('scope');
      }
      if (!tokens.refresh_token) return void done('error');

      const calendars = await listCalendars(tokens.access_token);
      const accountEmail = calendars.find((c) => c.primary)?.id ?? null;
      const existing = await GoogleCalendarConnection.findOne({ businessId: state.businessId });
      if (existing) {
        const old = open(existing.refreshTokenSealed);
        if (old && old !== tokens.refresh_token) await revokeToken(old);
        forgetAccessToken(state.businessId);
        if (existing.accountEmail !== accountEmail) {
          // A different Google account: the old mapping points at calendars this one cannot see.
          await removeGoogleBlocks(state.businessId);
          await GoogleEventLink.deleteMany({ businessId: state.businessId });
        }
      }
      await GoogleCalendarConnection.updateOne(
        { businessId: state.businessId },
        {
          $set: {
            connectedBy: state.userId,
            accountEmail,
            refreshTokenSealed: seal(tokens.refresh_token),
            status: 'active',
            lastError: null,
            lastSyncOk: null,
            lastSyncAt: null,
            outboundFullAt: null,
            ...(existing && existing.accountEmail !== accountEmail && { calendars: [], outboundCursor: null }),
          },
        },
        { upsert: true },
      );
      logger.info({ businessId: state.businessId }, 'google calendar connected');
      done('connected');
    } catch (err) {
      logger.warn({ err: err instanceof GoogleApiError ? err.message : err }, 'google calendar callback failed');
      done('error');
    }
  });

  return router;
}
