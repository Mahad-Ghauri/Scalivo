/**
 * Owner pushes that a job decides to send (renewals, trial endings, nudges,
 * follow-up lapses) wait for waking hours in the business's own timezone.
 * Event pushes — a booking, a cancellation, WhatsApp going down — are sent when
 * they happen; they are news, and the channel decides how loud they are.
 */
export const WAKING_START_HOUR = 9;
export const WAKING_END_HOUR = 21;

/** The hour of day (0–23) at `now` in `timezone`. */
export function localHour(timezone: string, now = new Date()): number {
  const hour = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, hour: '2-digit', hourCycle: 'h23' }).format(now);
  return Number(hour);
}

export function isWakingHour(timezone: string | null | undefined, now = new Date()): boolean {
  const hour = localHour(timezone || 'Asia/Karachi', now);
  return hour >= WAKING_START_HOUR && hour < WAKING_END_HOUR;
}
