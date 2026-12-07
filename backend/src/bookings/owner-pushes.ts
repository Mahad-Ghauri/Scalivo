import mongoose from 'mongoose';
import { BOOKING_STATUS } from '@scalivo/shared';
import { Booking } from '../models/Booking.js';
import { Business } from '../models/Business.js';
import { Client } from '../models/Client.js';
import { Service } from '../models/Service.js';
import { Staff } from '../models/Staff.js';
import { logger } from '../lib/logger.js';
import { pushToOwners, type PushMessage } from '../push/fcm.js';
import { type BookingFacts, customerLabel } from '../push/booking-events.js';

/**
 * Loading what a booking push says, and sending it.
 *
 * The copy is in push/booking-events.ts. Callers decide WHEN (once, on the
 * transition that made it true); these only gather the names. Never throws: a
 * push is a courtesy to the owner and must not fail the booking change that
 * caused it.
 */

type BookingLike = {
  _id: unknown;
  businessId: string;
  clientId: string;
  serviceId: string;
  staffId?: string | null;
  startsAt: Date;
};

export async function bookingFacts(booking: BookingLike, timezone?: string): Promise<BookingFacts> {
  // A malformed id is a missing name, not a failed push.
  const valid = (id: string | null | undefined): id is string => Boolean(id) && mongoose.isValidObjectId(id);
  const [business, client, service, staff] = await Promise.all([
    timezone || !valid(booking.businessId)
      ? null
      : Business.findById(booking.businessId).select('timezone').lean().maxTimeMS(5000),
    valid(booking.clientId) ? Client.findById(booking.clientId).select('displayName phone').lean().maxTimeMS(5000) : null,
    valid(booking.serviceId) ? Service.findById(booking.serviceId).select('name').lean().maxTimeMS(5000) : null,
    valid(booking.staffId) ? Staff.findById(booking.staffId).select('name').lean().maxTimeMS(5000) : null,
  ]);
  return {
    bookingId: String(booking._id),
    clientId: booking.clientId,
    who: customerLabel(client),
    serviceName: service?.name ?? 'Appointment',
    staffName: staff?.name ?? null,
    startsAt: booking.startsAt,
    timezone: timezone ?? business?.timezone ?? 'Asia/Karachi',
  };
}

/** Build from the booking's facts and push. Logs rather than throws. */
export async function pushAboutBooking(
  booking: BookingLike,
  build: (facts: BookingFacts) => PushMessage,
  timezone?: string,
): Promise<void> {
  try {
    await pushToOwners(booking.businessId, build(await bookingFacts(booking, timezone)));
  } catch (err) {
    logger.error({ err, bookingId: String(booking._id) }, 'could not build the owner push');
  }
}

/** Same, by id, for callers that do not hold the document. */
export async function pushAboutBookingId(
  bookingId: string,
  build: (facts: BookingFacts) => PushMessage,
): Promise<void> {
  try {
    const booking = await Booking.findById(bookingId)
      .select('businessId clientId serviceId staffId startsAt')
      .lean()
      .maxTimeMS(5000);
    if (booking) await pushAboutBooking(booking, build);
  } catch (err) {
    logger.error({ err, bookingId }, 'could not load the booking for an owner push');
  }
}

/**
 * Once per booking, ever: the owner is told about a message that never reached
 * the customer at most once, whether it was the confirmation or a reminder.
 * The claim is the same `undeliveredAlertAt` the reminder escalation uses, so
 * the two cannot both fire for one booking.
 */
export async function claimUndeliveredAlert(bookingId: string, now = new Date()): Promise<boolean> {
  // Only while it still matters: not for an appointment that is over or called off.
  const result = await Booking.updateOne(
    {
      _id: bookingId,
      undeliveredAlertAt: null,
      status: { $nin: [BOOKING_STATUS.CANCELLED, BOOKING_STATUS.COMPLETED, BOOKING_STATUS.NO_SHOW] },
      startsAt: { $gt: now },
    },
    { $set: { undeliveredAlertAt: now } },
  );
  return result.modifiedCount === 1;
}
