/** Month and rupee helpers for the expenses and profit views. Safe in client components. */

export const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `YYYY-MM` in the business's own calendar. */
export function currentMonth(timezone: string, now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
  })
    .format(now)
    .slice(0, 7);
}

/** `YYYY-MM`, `delta` months away. Plain calendar arithmetic, no timezone. */
export function shiftMonth(month: string, delta: number): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

/** `2026-03` → "March 2026" (or "Mar" when short). */
export function monthLabel(month: string, short = false): string {
  const d = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1));
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    month: short ? 'short' : 'long',
    ...(short ? {} : { year: 'numeric' }),
  }).format(d);
}

/** "1,250" or "1250.50" rupees → paisa; null unless a positive amount. */
export function parseRupees(input: string): number | null {
  const match = /^(\d{1,10})(?:\.(\d{1,2}))?$/.exec(input.replace(/[,\s]/g, ''));
  if (!match) return null;
  const minor = Number(match[1]) * 100 + Number((match[2] ?? '0').padEnd(2, '0'));
  return minor > 0 ? minor : null;
}

/** Paisa → the text the owner would have typed. */
export function rupeesInput(minor: number): string {
  return minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);
}

/** "Rs 8,000", with a minus sign for a loss. */
export function signedPrice(minor: number, format: (m: number) => string): string {
  return minor < 0 ? `-${format(-minor)}` : format(minor);
}
