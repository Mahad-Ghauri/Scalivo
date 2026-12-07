import { date, money } from './format';

/** Days after the paid period ends before an unpaid business moves to Growth. */
export const GRACE_DAYS = 7;
const DAY_MS = 86_400_000;

export const graceEnds = (paidUntil: Date) => new Date(paidUntil.getTime() + GRACE_DAYS * DAY_MS);

/**
 * The WhatsApp reminder the admin sends by hand (ADMIN_RESPONSIBILITIES.md
 * §1.5). The app's automatic push says the same, but an owner answers a
 * person on WhatsApp.
 */
export function renewalMessage({
  businessName,
  planLabel,
  amountMinor,
  paidUntil,
  now = new Date(),
}: {
  businessName: string;
  planLabel: string;
  amountMinor: number | null;
  paidUntil: Date;
  now?: Date | undefined;
}): string {
  const howToPay =
    'You can pay by bank transfer, Raast, JazzCash or Easypaisa; please reply here with the transaction ID once it is sent.';
  if (paidUntil.getTime() > now.getTime()) {
    const amount = amountMinor === null ? '' : `: ${money(amountMinor)}`;
    return `Assalam o Alaikum! Your Scalivo ${planLabel} plan for ${businessName} renews on ${date(paidUntil)}${amount}. ${howToPay}`;
  }
  const amount = amountMinor === null ? '' : ` of ${money(amountMinor)}`;
  return `Assalam o Alaikum! The Scalivo ${planLabel} payment${amount} for ${businessName} was due on ${date(paidUntil)} and has not arrived yet. If it is not received by ${date(graceEnds(paidUntil))}, ${businessName} moves to the Growth plan. ${howToPay}`;
}

/** A wa.me link that opens a chat with the message typed in; null without a number. */
export function whatsappLink(phone: string | null, text: string): string | null {
  const digits = phone?.replace(/\D/g, '') ?? '';
  return digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : null;
}
