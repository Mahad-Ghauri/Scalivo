import type { AnyBulkWriteOperation } from 'mongoose';
import { BOOKING_STATUS } from '@scalivo/shared';
import { BlockedTime } from '../models/BlockedTime.js';
import { Booking } from '../models/Booking.js';
import { Client } from '../models/Client.js';
import { Service } from '../models/Service.js';
import { Staff } from '../models/Staff.js';
import { configureBooking } from '../bookings/configuration.js';
import { businessDayBounds, addMinutes } from '../lib/time.js';
import { PUSH_CHANNEL, pushToOwners } from '../push/fcm.js';
import { customerLabel, when } from '../push/booking-events.js';
import { GoogleCalendarConnection } from '../models/GoogleCalendarConnection.js';
import { GoogleApiError, listEvents, type GoogleEvent } from './api.js';
import { SYNC_HORIZON_DAYS, SYNC_LOOKBACK_DAYS } from './config.js';

/**
 * Google → Scalivo: busy time in a mapped Google calendar becomes BlockedTime.
 *
 * Reusing BlockedTime is the point: availability, the booking path's isBlocked
 * check and the diary already honour it, and a block only ever removes future
 * offers — it never cancels anyone already booked. When a Google event lands on
 * an existing appointment the owner is pushed once instead (see conflicts below).
 *
 * Polled, not pushed. Google's watch channels need a public HTTPS endpoint with
 * a verified domain and renewal every few days; a five-minute poll with a sync
 * token costs one cheap request per calendar when nothing changed, and works on
 * a laptop. Watch channels are the upgrade once there is a production domain.
 */

const DAY_MS = 86_400_000;
/** The window slides forward with one full sync a day; in between, only changes are fetched. */
export const FULL_SYNC_EVERY_MS = DAY_MS;
const MAX_EVENTS = 5000;

export const GOOGLE_BLOCK_REASON = 'Busy in Google Calendar';

export interface MappedCalendar {
  calendarId: string;
  staffId?: string | null | undefined;
  syncToken?: string | null | undefined;
  fullSyncAt?: Date | null | undefined;
}

export interface Window {
  start: Date;
  end: Date;
}

export function syncWindow(now: Date): Window {
  return {
    start: new Date(now.getTime() - SYNC_LOOKBACK_DAYS * DAY_MS),
    end: new Date(now.getTime() + SYNC_HORIZON_DAYS * DAY_MS),
  };
}

/**
 * The interval a Google event makes busy, or null when it blocks nothing:
 * cancelled, marked "free" (transparent), declined, Scalivo's own appointment
 * echoed back, or outside the sync window. An all-day event blocks the whole of
 * its days in the business's timezone (Google's end date is exclusive).
 */
export function busyInterval(event: GoogleEvent, timezone: string, window: Window): Window | null {
  if (event.status === 'cancelled') return null;
  if (event.transparency === 'transparent') return null;
  if (event.extendedProperties?.private?.scalivoBookingId) return null;
  if (event.attendees?.some((a) => a.self && a.responseStatus === 'declined')) return null;

  let start: Date;
  let end: Date;
  try {
    if (event.start?.dateTime && event.end?.dateTime) {
      start = new Date(event.start.dateTime);
      end = new Date(event.end.dateTime);
    } else if (event.start?.date && event.end?.date) {
      start = businessDayBounds(event.start.date, timezone).start;
      end = businessDayBounds(event.end.date, timezone).start;
    } else return null;
  } catch {
    return null;
  }
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) return null;
  if (end <= window.start || start >= window.end) return null;
  // Clamped to the window: the daily full sync widens it again as days pass.
  return {
    start: start < window.start ? window.start : start,
    end: end > window.end ? window.end : end,
  };
}

/** Every page of one pass; a 410 on an incremental pass means "start over with a full sync". */
async function fetchChanges(
  accessToken: string,
  calendar: MappedCalendar,
  window: Window,
  full: boolean,
): Promise<{ events: GoogleEvent[]; syncToken: string | null; full: boolean }> {
  const query = full || !calendar.syncToken ? { timeMin: window.start, timeMax: window.end } : { syncToken: calendar.syncToken };
  const isFull = 'timeMin' in query;
  const events: GoogleEvent[] = [];
  let pageToken: string | undefined;
  let syncToken: string | null = null;
  try {
    do {
      const page = await listEvents(accessToken, calendar.calendarId, query, pageToken);
      events.push(...page.items);
      if (events.length > MAX_EVENTS) throw new Error('google calendar has too many events to sync');
      pageToken = page.nextPageToken;
      syncToken = page.nextSyncToken ?? syncToken;
    } while (pageToken);
  } catch (err) {
    if (!isFull && err instanceof GoogleApiError && err.status === 410) {
      return fetchChanges(accessToken, calendar, window, true);
    }
    throw err;
  }
  return { events, syncToken, full: isFull };
}

export interface InboundResult {
  /** Blocks written or removed. */
  changed: number;
  /** Conflict pushes sent. */
  conflicts: number;
  full: boolean;
}

export async function syncCalendarInbound(
  connectionId: unknown,
  businessId: string,
  timezone: string,
  calendar: MappedCalendar,
  accessToken: string,
  now = new Date(),
): Promise<InboundResult> {
  const window = syncWindow(now);
  const due =
    !calendar.syncToken || !calendar.fullSyncAt || now.getTime() - calendar.fullSyncAt.getTime() >= FULL_SYNC_EVERY_MS;
  const { events, syncToken, full } = await fetchChanges(accessToken, calendar, window, due);

  const base = { businessId, source: 'google', externalCalendarId: calendar.calendarId };
  const ops: AnyBulkWriteOperation[] = [];
  const busy = new Map<string, Window>();
  for (const event of events) {
    if (!event.id) continue;
    const interval = busyInterval(event, timezone, window);
    if (interval) {
      busy.set(event.id, interval);
      ops.push({
        updateOne: {
          filter: { ...base, externalEventId: event.id },
          update: {
            $set: {
              staffId: calendar.staffId ?? null,
              resourceId: null,
              startsAt: interval.start,
              endsAt: interval.end,
              reason: GOOGLE_BLOCK_REASON,
            },
          },
          upsert: true,
        },
      });
    } else {
      ops.push({ deleteOne: { filter: { ...base, externalEventId: event.id } } });
    }
  }
  // A full sync is the whole truth for the window: anything not in it is gone.
  if (full) ops.push({ deleteMany: { filter: { ...base, externalEventId: { $nin: [...busy.keys()] } } } });

  let changed = 0;
  if (ops.length > 0) {
    // Through the booking fence, like an owner-made block: a booking racing this
    // write either commits first (and is reported as a conflict) or retries and
    // sees the block.
    changed = await configureBooking(businessId, async (session) => {
      const result = await BlockedTime.bulkWrite(ops as never, { session, ordered: false });
      return result.upsertedCount + result.modifiedCount + result.deletedCount;
    });
  }

  await GoogleCalendarConnection.updateOne(
    { _id: connectionId, 'calendars.calendarId': calendar.calendarId },
    {
      $set: {
        'calendars.$.syncToken': syncToken,
        'calendars.$.lastSyncedAt': now,
        ...(full && { 'calendars.$.fullSyncAt': now }),
      },
    },
  );

  const conflicts = busy.size > 0 ? await reportConflicts(businessId, timezone, calendar, [...busy.keys()], now) : 0;
  return { changed, conflicts, full };
}

/**
 * A Google event now overlaps an appointment that is still on. The appointment
 * stands — the customer was promised it — so the owner decides. Claimed per
 * (block, booking) on the block itself, so each clash is pushed exactly once
 * however many syncs see it.
 */
async function reportConflicts(
  businessId: string,
  timezone: string,
  calendar: MappedCalendar,
  eventIds: string[],
  now: Date,
): Promise<number> {
  const blocks = await BlockedTime.find({
    businessId,
    source: 'google',
    externalCalendarId: calendar.calendarId,
    externalEventId: { $in: eventIds },
    endsAt: { $gt: now },
  })
    .select('_id staffId startsAt endsAt notifiedBookingIds')
    .lean();
  if (blocks.length === 0) return 0;

  const earliest = new Date(Math.min(...blocks.map((b) => b.startsAt.getTime())));
  const latest = new Date(Math.max(...blocks.map((b) => b.endsAt.getTime())));
  const bookings = await Booking.find({
    businessId,
    ...(calendar.staffId ? { staffId: calendar.staffId } : {}),
    status: {
      $in: [BOOKING_STATUS.PENDING, BOOKING_STATUS.AWAITING_APPROVAL, BOOKING_STATUS.AWAITING_DEPOSIT, BOOKING_STATUS.CONFIRMED],
    },
    // Widened by a day for long treatments; the real overlap is checked below.
    startsAt: { $lt: latest, $gte: new Date(Math.max(now.getTime(), earliest.getTime()) - DAY_MS) },
  })
    .select('_id staffId clientId serviceId startsAt durationMinutes appointmentHolderName')
    .limit(500)
    .lean();

  const clashes: { blockId: unknown; booking: (typeof bookings)[number] }[] = [];
  for (const block of blocks) {
    for (const booking of bookings) {
      const end = addMinutes(booking.startsAt, booking.durationMinutes);
      if (end <= now) continue;
      if (booking.startsAt < block.endsAt && end > block.startsAt && !block.notifiedBookingIds?.includes(String(booking._id)))
        clashes.push({ blockId: block._id, booking });
    }
  }
  if (clashes.length === 0) return 0;

  const [clients, services, staff] = await Promise.all([
    Client.find({ _id: { $in: clashes.map((c) => c.booking.clientId) } }).select('displayName phone').lean(),
    Service.find({ _id: { $in: clashes.map((c) => c.booking.serviceId) } }).select('name').lean(),
    Staff.find({ _id: { $in: clashes.map((c) => c.booking.staffId) } }).select('name').lean(),
  ]);
  const clientOf = new Map(clients.map((c) => [String(c._id), c]));
  const serviceOf = new Map(services.map((s) => [String(s._id), s.name]));
  const staffOf = new Map(staff.map((s) => [String(s._id), s.name]));

  let sent = 0;
  for (const { blockId, booking } of clashes) {
    const bookingId = String(booking._id);
    const claimed = await BlockedTime.updateOne(
      { _id: blockId, notifiedBookingIds: { $ne: bookingId } },
      { $addToSet: { notifiedBookingIds: bookingId } },
    );
    if (claimed.modifiedCount === 0) continue;
    const who = booking.appointmentHolderName?.trim() || customerLabel(clientOf.get(booking.clientId));
    const person = calendar.staffId ? (staffOf.get(booking.staffId) ?? 'Staff') : 'The business';
    await pushToOwners(businessId, {
      title: 'Google Calendar clash',
      body: `${person} is busy in Google Calendar during ${serviceOf.get(booking.serviceId) ?? 'an appointment'} with ${who}, ${when(booking.startsAt, timezone)}. The appointment is still booked — move it or keep it.`,
      channel: PUSH_CHANNEL.BOOKINGS,
      kind: 'calendar.conflict',
      route: '/appointment',
      bookingId,
      startsAt: booking.startsAt,
      collapseKey: `calendar-conflict:${bookingId}`,
    });
    sent++;
  }
  return sent;
}
