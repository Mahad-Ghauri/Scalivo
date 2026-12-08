/**
 * The owner's notification inbox: every push Scalivo sent, kept for 90 days.
 *
 * A plain module (not beside the components) so server and client components
 * can both import it — see the note in lib/agent.ts.
 */

export interface InboxNotification {
  id: string;
  kind: string | null;
  title: string;
  body: string;
  channel: string;
  route: string | null;
  bookingId: string | null;
  clientId: string | null;
  startsAt: string | null;
  createdAt: string;
  read: boolean;
}

export interface InboxPage {
  notifications: InboxNotification[];
  nextBefore: string | null;
  unread: number;
}

const OBJECT_ID = /^[a-f0-9]{24}$/i;

/**
 * Where a notification leads on the web dashboard.
 *
 * The backend names app routes (the push payload's `route`); this maps each to
 * the dashboard page that does the same job. Null when the web has no such
 * page, in which case the notification is shown without a link.
 */
export function inboxHref(businessId: string, n: Pick<InboxNotification, 'route' | 'bookingId' | 'clientId'>): string | null {
  const base = `/dashboard/${businessId}`;
  switch (n.route) {
    case '/appointment':
      return n.bookingId && OBJECT_ID.test(n.bookingId)
        ? `${base}/appointments?appointmentId=${n.bookingId}`
        : `${base}/appointments`;
    case '/appointments':
      return `${base}/appointments`;
    case '/client':
      return n.clientId && OBJECT_ID.test(n.clientId) ? `${base}/customers/${n.clientId}` : `${base}/customers`;
    case '/reviews':
      return `${base}/reviews`;
    case '/briefings':
      return `${base}/briefings`;
    case '/follow-ups':
      return `${base}/follow-ups`;
    case '/grow':
      return `${base}/grow`;
    case '/qr':
      return `${base}/whatsapp`;
    case '/setup':
      return base;
    // The plan card, the public profile and its photos all live in Settings.
    case '/plan':
    case '/profile':
    case '/photos':
      return `${base}/settings`;
    default:
      return null;
  }
}

export type InboxGroup = 'Today' | 'Yesterday' | 'Earlier';

/** Today / Yesterday / Earlier, by the business's calendar day, not the browser's. */
export function inboxGroup(createdAt: string, timezone: string, now = new Date()): InboxGroup {
  const day = (value: Date) =>
    new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(value);
  const days = Math.round((Date.parse(day(now)) - Date.parse(day(new Date(createdAt)))) / 86_400_000);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return 'Earlier';
}

/** '4:30 pm' today and yesterday; 'Tue 3 Dec, 4:30 pm' before that. */
export function inboxTime(createdAt: string, timezone: string, group: InboxGroup): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    ...(group === 'Earlier' && { weekday: 'short', day: 'numeric', month: 'short' }),
  }).format(new Date(createdAt));
}

/** A short label for what kind of notification it is. */
export function inboxTag(n: Pick<InboxNotification, 'channel' | 'kind'>): string {
  const kind = n.kind ?? '';
  if (n.channel === 'scalivo.session_health') return 'WhatsApp';
  if (n.channel === 'scalivo.briefings') return 'Summary';
  if (kind.startsWith('review.')) return 'Review';
  if (kind.startsWith('deposit.') || kind === 'booking.deposit_paid') return 'Deposit';
  if (kind.startsWith('customer.')) return 'Customer';
  if (kind.startsWith('campaign.')) return 'Campaign';
  if (kind.startsWith('followup.')) return 'Follow-up';
  if (kind.startsWith('booking.')) return 'Booking';
  if (n.channel === 'scalivo.account') return 'Account';
  return 'Notice';
}
