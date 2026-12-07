import { PUSH_CHANNEL, type PushMessage } from './fcm.js';

/**
 * Owner pushes about customers, reviews, the WhatsApp session, campaigns and
 * follow-ups (docs/NOTIFICATIONS_PLAN.md §4). Pure: each takes the facts and
 * returns the message, so the wording is tested without a database.
 *
 * Every route here is one the app lists in kPushRoutes; a route it does not
 * know is a tap that does nothing.
 */

const customerName = (name: string | null | undefined) => name?.trim() || 'A customer';
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The three ways a WhatsApp conversation ends up needing a person. */
export type CustomerAlert = 'help' | 'stuck' | 'waiting';

export function customerAlertPush(
  alert: CustomerAlert,
  facts: { businessName: string; clientId: string; clientName: string | null },
): PushMessage {
  const who = customerName(facts.clientName);
  const copy = {
    help: { title: `${facts.businessName} — a customer needs help`, body: `${who} asked to speak to someone.` },
    stuck: {
      title: `${who} is stuck with the booking bot`,
      body: "They couldn't get past a step three times and were told someone will reply. Message them on WhatsApp.",
    },
    waiting: {
      title: `${who} wrote again`,
      body: 'They are waiting for a person to reply. Message them on WhatsApp.',
    },
  }[alert];
  return {
    ...copy,
    channel: PUSH_CHANNEL.BOOKINGS,
    route: '/client',
    kind: `customer.${alert}`,
    clientId: facts.clientId,
    // Help, stuck and waiting about one customer are one conversation: the
    // latest replaces the earlier one on the device.
    collapseKey: `customer:${facts.clientId}`,
  };
}

export function lowReviewPush(facts: {
  businessName: string;
  rating: number;
  authorName: string;
  serviceName: string | null;
  bookingId: string;
  clientId: string;
}): PushMessage {
  return {
    title: `${facts.businessName} — a customer wasn't happy`,
    body:
      `${facts.authorName} rated ${facts.serviceName ?? 'their appointment'} ` +
      `${facts.rating}/5. It has not been published — worth a call.`,
    channel: PUSH_CHANNEL.BOOKINGS,
    route: '/reviews',
    kind: 'review.low',
    bookingId: facts.bookingId,
    clientId: facts.clientId,
  };
}

export function goodReviewPush(facts: {
  rating: number;
  authorName: string;
  serviceName: string | null;
  bookingId: string;
  clientId: string;
}): PushMessage {
  const stars = '★'.repeat(Math.max(1, Math.min(5, facts.rating)));
  return {
    title: `New ${stars} review from ${facts.authorName}`,
    body: facts.serviceName
      ? `For ${facts.serviceName}. It is on your public profile.`
      : 'It is on your public profile.',
    channel: PUSH_CHANNEL.BOOKINGS,
    route: '/reviews',
    kind: 'review.good',
    bookingId: facts.bookingId,
    clientId: facts.clientId,
  };
}

/** Statuses the alarm fires on; `action_required` needs the phone, not a QR. */
export function sessionDownPush(facts: { businessName: string; status: string; queuedMessages: number }): PushMessage {
  const waiting =
    facts.queuedMessages > 0 ? ` ${plural(facts.queuedMessages, 'message')} waiting.` : '';
  const actionRequired = facts.status === 'action_required';
  return {
    title: actionRequired ? 'WhatsApp needs attention' : 'WhatsApp disconnected',
    body: actionRequired
      ? `${facts.businessName} can't receive bookings until you open WhatsApp on the business phone.${waiting}`
      : `${facts.businessName} can't receive bookings right now.${waiting} Tap to reconnect.`,
    channel: PUSH_CHANNEL.SESSION_HEALTH,
    // Straight to the QR screen. Landing on Home and making a worried owner
    // hunt for the fix wastes the minutes the alert just bought.
    route: '/qr',
    kind: 'session.down',
    // Re-alarms every 30 minutes during a long outage: one notification, refreshed.
    collapseKey: 'session',
  };
}

export function sessionRestoredPush(facts: { businessName: string }): PushMessage {
  return {
    title: 'WhatsApp is back',
    body: `${facts.businessName} can take bookings again. Messages queued during the outage are going out now.`,
    channel: PUSH_CHANNEL.SESSION_HEALTH,
    // No route: there is nothing to do, and opening the app is enough.
    kind: 'session.restored',
    // Replaces the "disconnected" notification still in the tray.
    collapseKey: 'session',
  };
}

export function missedMessagesPush(facts: { businessName: string; count: number }): PushMessage {
  return {
    title: `${plural(facts.count, 'message')} not answered`,
    body:
      `${facts.count === 1 ? 'A message' : `${facts.count} messages`} reached ${facts.businessName} ` +
      "while WhatsApp was disconnected and the bot didn't answer. Check WhatsApp on the business phone.",
    channel: PUSH_CHANNEL.BOOKINGS,
    route: '/appointments',
    kind: 'session.missed_messages',
    collapseKey: 'session:missed',
  };
}

export function numberChangedPush(facts: { businessName: string; from: string; to: string }): PushMessage {
  return {
    title: 'Your WhatsApp number changed',
    body:
      `${facts.businessName} is now on +${facts.to} (was +${facts.from}). ` +
      'Update any poster, QR code or link that shows the old number.',
    channel: PUSH_CHANNEL.ACCOUNT,
    kind: 'session.number_changed',
  };
}

export function campaignFinishedPush(facts: { campaignId: string; sent: number }): PushMessage {
  return {
    title: 'Campaign sent',
    body:
      facts.sent > 0
        ? `Your message went to ${plural(facts.sent, 'customer')}. Replies and bookings show on the Grow tab.`
        : 'Your campaign finished, but no customers were eligible to receive it.',
    channel: PUSH_CHANNEL.BRIEFING,
    route: '/grow',
    kind: 'campaign.finished',
    collapseKey: `campaign:${facts.campaignId}`,
  };
}

export function campaignStalledPush(facts: { campaignId: string }): PushMessage {
  return {
    title: "Your campaign can't send",
    body: 'WhatsApp is not connected for this business. Connect it and the campaign carries on.',
    channel: PUSH_CHANNEL.BRIEFING,
    route: '/qr',
    kind: 'campaign.stalled',
    collapseKey: `campaign:${facts.campaignId}`,
  };
}

const LAPSE_REASON: Record<string, string> = {
  no_reply: "They didn't reply.",
  opted_out: 'They opted out of WhatsApp messages.',
  unreachable: 'No WhatsApp number on file.',
  service_retired: 'That service is no longer active.',
  visit_not_marked_complete: 'The visit was never marked complete.',
};

export function followUpLapsedPush(facts: {
  who: string;
  serviceName: string | null;
  reason: string;
  bookingId: string;
  clientId: string;
}): PushMessage {
  return {
    title: `Follow-up: contact ${facts.who}`,
    body: `${facts.serviceName ?? 'Their follow-up'} is due and isn't booked. ${LAPSE_REASON[facts.reason] ?? ''}`.trim(),
    channel: PUSH_CHANNEL.BOOKINGS,
    route: '/follow-ups',
    kind: 'followup.lapsed',
    bookingId: facts.bookingId,
    clientId: facts.clientId,
    collapseKey: `followup:${facts.bookingId}`,
  };
}
