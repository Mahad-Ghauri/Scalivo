import { describe, expect, it } from 'vitest';
import { graceEnds, renewalMessage, whatsappLink } from '@/lib/renewal';

const paidUntil = new Date('2026-12-20T18:59:59.000Z');
const base = { businessName: 'Glow Studio', planLabel: 'Pro', amountMinor: 699_900, paidUntil };

describe('renewal message', () => {
  it('before the due date: amount, date and how to pay', () => {
    const text = renewalMessage({ ...base, now: new Date('2026-12-16T00:00:00Z') });
    expect(text).toContain('Your Scalivo Pro plan for Glow Studio renews on 20 Dec 2026: Rs 6,999.');
    expect(text).toContain('bank transfer, Raast, JazzCash or Easypaisa');
    expect(text).toContain('transaction ID');
    expect(text).not.toMatch(/Growth/);
  });

  it('after it: overdue, with the day the business moves to Growth', () => {
    const text = renewalMessage({ ...base, now: new Date('2026-12-22T00:00:00Z') });
    expect(text).toContain('payment of Rs 6,999 for Glow Studio was due on 20 Dec 2026');
    expect(text).toContain('not received by 27 Dec 2026, Glow Studio moves to the Growth plan');
  });

  it('leaves the amount out when the business has never paid', () => {
    expect(renewalMessage({ ...base, amountMinor: null, now: new Date('2026-12-16T00:00:00Z') })).toContain('renews on 20 Dec 2026. You can pay');
  });

  it('grace ends seven days after the paid period', () => {
    expect(graceEnds(paidUntil).toISOString()).toBe('2026-12-27T18:59:59.000Z');
  });
});

describe('whatsappLink', () => {
  it('opens a chat with the message typed in, encoded', () => {
    expect(whatsappLink('923001234567', 'Rs 6,999 & thanks?')).toBe('https://wa.me/923001234567?text=Rs%206%2C999%20%26%20thanks%3F');
  });

  it('keeps digits only, and gives nothing without a number', () => {
    expect(whatsappLink('+92 300-1234567', 'hi')).toBe('https://wa.me/923001234567?text=hi');
    expect(whatsappLink(null, 'hi')).toBeNull();
    expect(whatsappLink('', 'hi')).toBeNull();
  });
});
