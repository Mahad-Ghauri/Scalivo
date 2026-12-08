import { createHash } from 'node:crypto';
import { BOOKING_STATUS } from '@scalivo/shared';
import { Booking } from '../models/Booking.js';
import { Client } from '../models/Client.js';
import { GoogleCalendarConnection } from '../models/GoogleCalendarConnection.js';
import { GoogleEventLink } from '../models/GoogleEventLink.js';
import { Service } from '../models/Service.js';
import { Staff } from '../models/Staff.js';
import { addMinutes, toBusinessLocal } from '../lib/time.js';
import { customerLabel } from '../push/booking-events.js';
import { logger } from '../lib/logger.js';
import {
  GoogleApiError,
  GoogleAuthRevoked,
  deleteEvent,
  insertEvent,
  updateEvent,
  type EventBody,
} from './api.js';
import { syncWindow } from './inbound.js';

/**
 * Scalivo → Google: each appointment of a mapped staff member is mirrored as an
 * event in their calendar (or the whole-business calendar when they have none).
 *
 * Driven by a job, not by hooks in the booking flows. A booking is created,
 * moved and cancelled from a dozen places (WhatsApp, the web, the app, deposits,
 * approvals, expiry jobs), and a Google outage must never fail any of them. So
 * the job asks "which bookings changed since my cursor?" every minute and makes
 * Google match. Every write is idempotent: the desired event is hashed, the
 * event id is chosen by us, and a failed write is retried with backoff.
 */

const DAY_MS = 86_400_000;
/** Re-check every booking in the window once a day, catching anything the cursor missed. */
const FULL_EVERY_MS = DAY_MS;
/** Bookings written while the previous pass ran are picked up by overlapping the cursor. */
const CURSOR_OVERLAP_MS = 2 * 60_000;
const BATCH = 500;
const MAX_ATTEMPTS = 8;

const STATUS_PREFIX: Partial<Record<string, string>> = {
  [BOOKING_STATUS.PENDING]: '(Pending) ',
  [BOOKING_STATUS.AWAITING_APPROVAL]: '(Needs approval) ',
  [BOOKING_STATUS.AWAITING_DEPOSIT]: '(Awaiting deposit) ',
  [BOOKING_STATUS.NO_SHOW]: '(No-show) ',
};

/** Retry delay: 1, 2, 4 … minutes, capped at six hours. */
export const backoffMs = (attempts: number) => Math.min(2 ** Math.max(0, attempts - 1) * 60_000, 6 * 60 * 60_000);

/**
 * Our own event id: Google accepts client ids in base32hex (0-9, a-v), and a
 * Mongo id is hex, so "scalivo" + id + generation is valid and unique per
 * booking per (re)creation.
 */
export const eventIdFor = (bookingId: string, generation: number) =>
  `scalivo${bookingId.toLowerCase()}${generation.toString(32)}`;

interface ConnectionView {
  _id: unknown;
  businessId: string;
  includePhone?: boolean | null;
  outboundCursor?: Date | null;
  outboundFullAt?: Date | null;
  calendars: { calendarId: string; staffId?: string | null; writable?: boolean | null }[];
}

interface BookingRow {
  _id: unknown;
  staffId: string;
  clientId: string;
  serviceId: string;
  startsAt: Date;
  durationMinutes: number;
  status: string;
  appointmentHolderName?: string | null;
}

interface Names {
  client: Map<string, { displayName?: string | null; phone?: string | null }>;
  service: Map<string, string>;
  staff: Map<string, string>;
}

export function targetCalendar(connection: ConnectionView, staffId: string): string | null {
  const writable = connection.calendars.filter((c) => c.writable !== false);
  return (writable.find((c) => c.staffId === staffId) ?? writable.find((c) => !c.staffId))?.calendarId ?? null;
}

/** The event this booking should be, or null when it should not be in Google at all. */
export function desiredEvent(
  connection: ConnectionView,
  booking: BookingRow,
  names: Names,
  timezone: string,
  businessName: string,
): { calendarId: string; body: EventBody; hash: string } | null {
  if (booking.status === BOOKING_STATUS.CANCELLED) return null;
  const calendarId = targetCalendar(connection, booking.staffId);
  if (!calendarId) return null;

  const bookingId = String(booking._id);
  const client = names.client.get(booking.clientId);
  const who = booking.appointmentHolderName?.trim() || client?.displayName?.trim() || customerLabel(client);
  const service = names.service.get(booking.serviceId) ?? 'Appointment';
  const staff = names.staff.get(booking.staffId) ?? null;
  const description = [
    `Booked in Scalivo for ${businessName}.`,
    `Service: ${service}`,
    staff && `With: ${staff}`,
    connection.includePhone && client?.phone && `Phone: +${client.phone}`,
    'Change or cancel it in Scalivo — edits made here are overwritten.',
  ]
    .filter(Boolean)
    .join('\n');
  const end = addMinutes(booking.startsAt, booking.durationMinutes);
  const body: EventBody = {
    summary: `${STATUS_PREFIX[booking.status] ?? ''}${service} — ${who}`,
    description,
    start: { dateTime: toBusinessLocal(booking.startsAt, timezone).toISO()!, timeZone: timezone },
    end: { dateTime: toBusinessLocal(end, timezone).toISO()!, timeZone: timezone },
    transparency: 'opaque',
    extendedProperties: { private: { scalivoBookingId: bookingId, scalivoBusinessId: connection.businessId } },
  };
  const hash = createHash('sha256').update(JSON.stringify({ calendarId, body })).digest('base64url');
  return { calendarId, body, hash };
}

async function loadNames(bookings: BookingRow[]): Promise<Names> {
  const [clients, services, staff] = await Promise.all([
    Client.find({ _id: { $in: [...new Set(bookings.map((b) => b.clientId))] } }).select('displayName phone').lean(),
    Service.find({ _id: { $in: [...new Set(bookings.map((b) => b.serviceId))] } }).select('name').lean(),
    Staff.find({ _id: { $in: [...new Set(bookings.map((b) => b.staffId))] } }).select('name').lean(),
  ]);
  return {
    client: new Map(clients.map((c) => [String(c._id), c])),
    service: new Map(services.map((s) => [String(s._id), s.name])),
    staff: new Map(staff.map((s) => [String(s._id), s.name])),
  };
}

const BOOKING_FIELDS = '_id staffId clientId serviceId startsAt durationMinutes status appointmentHolderName';

export interface OutboundResult {
  written: number;
  deleted: number;
  failed: number;
  full: boolean;
}

export async function syncOutbound(
  connection: ConnectionView,
  timezone: string,
  businessName: string,
  accessToken: string,
  now = new Date(),
): Promise<OutboundResult> {
  const businessId = connection.businessId;
  const window = syncWindow(now);
  const full = !connection.outboundFullAt || now.getTime() - connection.outboundFullAt.getTime() >= FULL_EVERY_MS;
  const since = connection.outboundCursor ? new Date(connection.outboundCursor.getTime() - CURSOR_OVERLAP_MS) : null;

  const changed = (await Booking.find({
    businessId,
    ...(full || !since
      ? { startsAt: { $gte: window.start, $lt: window.end } }
      : { updatedAt: { $gte: since }, startsAt: { $gte: window.start } }),
  })
    .select(`${BOOKING_FIELDS} updatedAt`)
    .sort(full || !since ? { startsAt: 1 } : { updatedAt: 1 })
    .limit(full ? 4 * BATCH : BATCH)
    .lean()) as unknown as (BookingRow & { updatedAt: Date })[];
  const capped = changed.length >= (full ? 4 * BATCH : BATCH);

  const seen = new Set(changed.map((b) => String(b._id)));
  // Links to retry, plus — on a full pass — links whose booking left the window
  // or no longer exists, so their events are corrected or removed.
  const extraLinks = await GoogleEventLink.find({
    businessId,
    bookingId: { $nin: [...seen] },
    ...(full ? {} : { state: 'failed', nextAttemptAt: { $lte: now } }),
  })
    .select('bookingId')
    .limit(BATCH)
    .lean();
  const extra = extraLinks.length
    ? ((await Booking.find({ businessId, _id: { $in: extraLinks.map((l) => l.bookingId) } })
        .select(BOOKING_FIELDS)
        .lean()) as unknown as BookingRow[])
    : [];
  const bookings = [...changed, ...extra];
  const present = new Set(bookings.map((b) => String(b._id)));
  const orphaned = extraLinks.map((l) => l.bookingId).filter((id) => !present.has(id));

  const links = new Map(
    (
      await GoogleEventLink.find({ businessId, bookingId: { $in: [...present, ...orphaned] } }).lean()
    ).map((l) => [l.bookingId, l]),
  );
  const names = await loadNames(bookings);

  const result: OutboundResult = { written: 0, deleted: 0, failed: 0, full };
  const work: { bookingId: string; desired: ReturnType<typeof desiredEvent> }[] = [
    ...bookings.map((b) => ({ bookingId: String(b._id), desired: desiredEvent(connection, b, names, timezone, businessName) })),
    ...orphaned.map((bookingId) => ({ bookingId, desired: null })),
  ];

  // Appointments that ended before the window are history: their event stays in
  // Google as it was, and the link row is dropped so it is not re-checked daily.
  const past = new Set(
    bookings.filter((b) => addMinutes(b.startsAt, b.durationMinutes) < window.start).map((b) => String(b._id)),
  );

  for (const { bookingId, desired } of work) {
    const link = links.get(bookingId);
    if (past.has(bookingId)) {
      if (link) await GoogleEventLink.deleteOne({ businessId, bookingId });
      continue;
    }
    // Nothing to do: never mirrored and should not be, or already exactly right.
    if (!desired && !link) continue;
    if (desired && link?.state === 'synced' && link.hash === desired.hash && link.eventId) continue;
    // A failed write waits out its backoff, except on the daily full pass.
    if (link?.state === 'failed' && link.nextAttemptAt && link.nextAttemptAt > now && !full) continue;

    try {
      if (!desired) {
        if (link?.eventId && link.calendarId) await deleteEvent(accessToken, link.calendarId, link.eventId);
        await GoogleEventLink.deleteOne({ businessId, bookingId });
        result.deleted++;
        continue;
      }
      let generation = link?.generation ?? 0;
      let eventId = link?.eventId ?? null;
      if (eventId && link?.calendarId && link.calendarId !== desired.calendarId) {
        // Re-assigned to someone with a different calendar: move it.
        await deleteEvent(accessToken, link.calendarId, eventId);
        eventId = null;
        generation++;
      }
      if (eventId) {
        try {
          await updateEvent(accessToken, desired.calendarId, eventId, desired.body);
        } catch (err) {
          // Gone from Google entirely: make it again under a fresh id.
          if (!(err instanceof GoogleApiError && (err.status === 404 || err.status === 410))) throw err;
          eventId = null;
          generation++;
        }
      }
      if (!eventId) {
        eventId = eventIdFor(bookingId, generation);
        try {
          await insertEvent(accessToken, desired.calendarId, { ...desired.body, id: eventId });
        } catch (err) {
          // 409: this id exists — an earlier attempt succeeded before we could
          // record it. Overwrite it with what it should be.
          if (!(err instanceof GoogleApiError && err.status === 409)) throw err;
          await updateEvent(accessToken, desired.calendarId, eventId, desired.body);
        }
      }
      await GoogleEventLink.updateOne(
        { businessId, bookingId },
        {
          $set: {
            calendarId: desired.calendarId,
            eventId,
            generation,
            hash: desired.hash,
            state: 'synced',
            attempts: 0,
            nextAttemptAt: null,
            lastError: null,
          },
        },
        { upsert: true },
      );
      result.written++;
    } catch (err) {
      if (err instanceof GoogleAuthRevoked) throw err;
      if (err instanceof GoogleApiError && err.status === 401) throw new GoogleAuthRevoked();
      const attempts = (link?.attempts ?? 0) + 1;
      result.failed++;
      logger.warn({ err, businessId, bookingId, attempts }, 'google calendar write failed');
      await GoogleEventLink.updateOne(
        { businessId, bookingId },
        {
          $set: {
            state: 'failed',
            attempts,
            // After MAX_ATTEMPTS only the daily full pass tries again.
            nextAttemptAt: attempts >= MAX_ATTEMPTS ? new Date(now.getTime() + DAY_MS) : new Date(now.getTime() + backoffMs(attempts)),
            lastError: err instanceof Error ? err.message.slice(0, 300) : 'unknown error',
          },
          $setOnInsert: { calendarId: null, eventId: null, generation: 0, hash: null },
        },
        { upsert: true },
      );
    }
  }

  await GoogleCalendarConnection.updateOne(
    { _id: connection._id },
    {
      $set: {
        // A capped incremental page continues from its last row next time.
        outboundCursor: capped && !full && since ? changed[changed.length - 1]!.updatedAt : now,
        ...(full && { outboundFullAt: now }),
      },
    },
  );
  return result;
}
