import { formatLocal } from '../lib/time.js';
import { formatPrice } from '../whatsapp/messages.js';
import { PUSH_CHANNEL, type PushMessage } from './fcm.js';

/**
 * What the owner is told when something happens to a booking they did not do
 * themselves (docs/NOTIFICATIONS_PLAN.md §4, Bookings). Pure: every function
 * takes what it needs and returns the push, so the copy lives in one place and
 * is tested without a database. Loading the data and sending is
 * bookings/owner-pushes.ts.
 *
 * Every push opens the appointment (`/appointment` with its id and time) and
 * carries `collapseKey: booking:<id>`, so a later push about the same booking
 * — "cancelled" after "new booking" — replaces the earlier one on the phone
 * instead of stacking under it.
 */

export interface BookingFacts {
  bookingId: string;
  clientId?: string | null;
  /** The customer as the owner knows them: name, else phone, else "A customer". */
  who: string;
  serviceName: string;
  staffName?: string | null;
  startsAt: Date;
  timezone: string;
}

/** "Tue 9 Dec, 4:00 pm" in the business's own timezone. */
export const when = (instant: Date, timezone: string) => formatLocal(instant, timezone, 'ccc d LLL, h:mm a').replace(/AM|PM/, (m) => m.toLowerCase());

/** "4:00 pm". */
export const clock = (instant: Date, timezone: string) => formatLocal(instant, timezone, 'h:mm a').replace(/AM|PM/, (m) => m.toLowerCase());

const sameDay = (a: Date, b: Date, timezone: string) =>
  formatLocal(a, timezone, 'yyyy-LL-dd') === formatLocal(b, timezone, 'yyyy-LL-dd');

/** Name, else "+<phone>", else "A customer". */
export function customerLabel(client: { displayName?: string | null; phone?: string | null } | null | undefined): string {
  const name = client?.displayName?.trim();
  if (name) return name;
  if (client?.phone) return `+${client.phone}`;
  return 'A customer';
}

function base(facts: BookingFacts, kind: string, channel: PushMessage['channel'] = PUSH_CHANNEL.BOOKINGS) {
  return {
    channel,
    kind,
    route: '/appointment',
    bookingId: facts.bookingId,
    ...(facts.clientId ? { clientId: facts.clientId } : {}),
    startsAt: facts.startsAt,
    collapseKey: `booking:${facts.bookingId}`,
  } satisfies Omit<PushMessage, 'title' | 'body'>;
}

const what = (facts: BookingFacts) => `${facts.serviceName}, ${when(facts.startsAt, facts.timezone)}`;

/**
 * A customer booked (WhatsApp, website, their own page), or paid the deposit
 * that confirms the booking. `services` > 1 is a multi-service visit, told once.
 */
export function bookingCreated(
  facts: BookingFacts,
  options: { source?: string | null; services?: number; depositPaid?: boolean } = {},
): PushMessage {
  const services = options.services ?? 1;
  const detail =
    services > 1
      ? `${services} services from ${when(facts.startsAt, facts.timezone)}`
      : `${facts.serviceName}${facts.staffName ? ` with ${facts.staffName}` : ''}, ${when(facts.startsAt, facts.timezone)}`;
  return {
    ...base(facts, options.depositPaid ? 'booking.deposit_paid' : 'booking.created'),
    title: options.depositPaid ? `Deposit paid: ${facts.who} is booked` : `New booking: ${facts.who}`,
    body: options.source === 'web' ? `${detail} · via your website` : detail,
  };
}

/** The owner must accept or decline before `expiresAt`, or the request lapses. */
export function approvalRequested(facts: BookingFacts, options: { expiresAt: Date | null; services?: number }): PushMessage {
  const services = options.services ?? 1;
  const detail =
    services > 1 ? `${services} services from ${when(facts.startsAt, facts.timezone)}` : what(facts);
  const expiry = options.expiresAt
    ? ` Accept or decline by ${sameDay(options.expiresAt, new Date(), facts.timezone) ? clock(options.expiresAt, facts.timezone) : when(options.expiresAt, facts.timezone)}.`
    : ' Accept or decline it in your calendar.';
  return {
    ...base(facts, 'booking.approval_requested'),
    title: `Approve ${facts.who}'s booking?`,
    body: `${detail}.${expiry}`,
  };
}

export function approvalExpired(facts: BookingFacts): PushMessage {
  return {
    ...base(facts, 'booking.approval_expired'),
    title: `${facts.who}'s request expired`,
    body: `${what(facts)} wasn't accepted in time. The customer has been told, and the slot is free.`,
  };
}

export function cancelledByCustomer(facts: BookingFacts): PushMessage {
  return {
    ...base(facts, 'booking.cancelled'),
    title: `${facts.who} cancelled`,
    body: `${what(facts)}. The slot is free again.`,
  };
}

/** "from 4:00 pm to 6:00 pm on Tue 9 Dec", or both full dates when the day changed. */
export function rescheduledByCustomer(facts: BookingFacts, previousStartsAt: Date): PushMessage {
  const tz = facts.timezone;
  const move = sameDay(previousStartsAt, facts.startsAt, tz)
    ? `from ${clock(previousStartsAt, tz)} to ${clock(facts.startsAt, tz)} on ${formatLocal(facts.startsAt, tz, 'ccc d LLL')}`
    : `from ${when(previousStartsAt, tz)} to ${when(facts.startsAt, tz)}`;
  return {
    ...base(facts, 'booking.rescheduled'),
    title: `${facts.who} moved their booking`,
    body: `${facts.serviceName} ${move}.`,
  };
}

export function depositExpired(facts: BookingFacts): PushMessage {
  return {
    ...base(facts, 'booking.deposit_expired'),
    title: `${facts.who} didn't pay the deposit`,
    body: `${what(facts)} is free again. The customer has been told.`,
  };
}

/** The "you're booked" message never reached the customer: failed for good, or they have no WhatsApp. */
export function confirmationUndelivered(facts: BookingFacts): PushMessage {
  return {
    ...base(facts, 'booking.confirmation_undelivered'),
    title: `Booking confirmation didn't reach ${facts.who}`,
    body: `${what(facts)}. They may not know they're booked. Tap to contact them.`,
  };
}

export function unconfirmed(facts: BookingFacts): PushMessage {
  return {
    ...base(facts, 'booking.unconfirmed'),
    title: `${facts.who} hasn't confirmed`,
    body: `${what(facts)}. Tap to call or message them.`,
  };
}

export function reminderUndelivered(facts: BookingFacts): PushMessage {
  return {
    ...base(facts, 'booking.undelivered'),
    title: `Reminder didn't reach ${facts.who}`,
    body: `${what(facts)}. They may not know. Tap to contact them.`,
  };
}

/* ── deposit money (Account and billing) ── */

/** Signed by the gateway, but not the amount asked for. Never confirmed on; somebody has to look. */
export function depositMismatch(facts: BookingFacts, amounts: { expectedMinor: number; receivedMinor: number }): PushMessage {
  return {
    ...base(facts, 'deposit.mismatch', PUSH_CHANNEL.ACCOUNT),
    collapseKey: `deposit:${facts.bookingId}`,
    title: 'A deposit payment needs checking',
    body: `${facts.who} paid ${formatPrice(amounts.receivedMinor)} for a ${formatPrice(amounts.expectedMinor)} deposit (${what(facts)}). The booking is not confirmed. Check your payment account.`,
  };
}

/** The gateway refused the refund, or cannot refund automatically: the owner has to pay it back by hand. */
export function refundFailed(facts: BookingFacts, amountMinor: number): PushMessage {
  return {
    ...base(facts, 'deposit.refund_failed', PUSH_CHANNEL.ACCOUNT),
    collapseKey: `deposit:${facts.bookingId}`,
    title: `Refund to ${facts.who} didn't go through`,
    body: `${formatPrice(amountMinor)} deposit for ${what(facts)}. Refund it yourself, or contact Scalivo support.`,
  };
}

/** Money that arrived after the booking stopped waiting for it (expired, cancelled, paid twice) went back. */
export function depositAutoRefunded(facts: BookingFacts, amountMinor: number): PushMessage {
  return {
    ...base(facts, 'deposit.auto_refunded', PUSH_CHANNEL.ACCOUNT),
    collapseKey: `deposit:${facts.bookingId}`,
    title: `Deposit refunded to ${facts.who}`,
    body: `${formatPrice(amountMinor)} arrived after ${what(facts)} was no longer waiting for it, so it was refunded automatically.`,
  };
}
