/** Display helpers. Pure, so they are unit-tested without a browser. */

const PKT = 'Asia/Karachi';

export function money(amountMinor: number): string {
  const rupees = amountMinor / 100;
  const sign = rupees < 0 ? '−' : '';
  return `${sign}Rs ${Math.abs(rupees).toLocaleString('en-PK', { maximumFractionDigits: 2 })}`;
}

export function date(value: Date | null): string {
  if (!value) return '—';
  return value.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: PKT });
}

export function dateTime(value: Date | null): string {
  if (!value) return '—';
  return value.toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: PKT,
  });
}

/** "in 3 days", "2 days ago", "today": for trial ends and paid-until. */
export function relativeDays(value: Date | null, now = new Date()): string {
  if (!value) return '—';
  const days = Math.round((value.getTime() - now.getTime()) / 86_400_000);
  if (days === 0) return 'today';
  if (days > 0) return `in ${days} ${days === 1 ? 'day' : 'days'}`;
  return `${-days} ${days === -1 ? 'day' : 'days'} ago`;
}

export const PLAN_LABEL: Record<string, string> = { growth: 'Growth', pro: 'Pro' };

/** A business with no plan predates plans and is treated as Pro. */
export function planLabel(plan: string | null): string {
  return plan ? (PLAN_LABEL[plan] ?? plan) : 'Pro (legacy)';
}

export const METHOD_LABEL: Record<string, string> = {
  bank_transfer: 'Bank transfer',
  raast: 'Raast',
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
  cash: 'Cash',
};

export const FILTER_LABEL: Record<string, string> = {
  all: 'All',
  whatsapp_down: 'WhatsApp not ready',
  trial_ending: 'Trial ending this week',
  renewal_due: 'Renewal due in 5 days',
  in_grace: 'In grace period',
  overdue: 'Payment overdue',
  unpublished: 'Not published',
};

export const ACTION_LABEL: Record<string, string> = {
  'plan.change': 'Changed plan',
  'payment.record': 'Recorded payment',
  'payment.refund': 'Recorded refund',
  'listing.remove': 'Removed listing',
  'listing.restore': 'Restored listing',
  'review.hide': 'Hid review',
  'owner.password_link': 'Sent password link',
  'owner.disable': 'Disabled owner account',
  'owner.enable': 'Re-enabled owner account',
  'owner.transfer': 'Transferred ownership',
  'clients.merge': 'Merged customers',
  'image.takedown': 'Took down image',
};

export function whatsappTone(status: string): 'good' | 'warn' | 'bad' {
  if (status === 'ready') return 'good';
  if (status === 'disconnected' || status === 'failed' || status === 'action_required') return 'bad';
  return 'warn';
}

/** Rupees typed in a form, as paisa. Null for anything that is not a plain amount. */
export function parseRupees(input: string): number | null {
  const cleaned = input.replace(/[,\s]/g, '');
  if (!/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}
