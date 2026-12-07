import { describe, expect, it } from 'vitest';
import { date, money, parseRupees, planLabel, relativeDays, whatsappTone } from '@/lib/format';

describe('money', () => {
  it('formats paisa as rupees with grouping', () => {
    expect(money(399_900)).toBe('Rs 3,999');
    expect(money(12_345_650)).toBe('Rs 123,456.5');
  });

  it('marks refunds with a minus sign', () => {
    expect(money(-100_000)).toBe('−Rs 1,000');
  });
});

describe('parseRupees', () => {
  it.each([
    ['3999', 399_900],
    ['3,999', 399_900],
    [' 3999.5 ', 399_950],
    ['0.01', 1],
  ])('reads %j', (input, expected) => {
    expect(parseRupees(input)).toBe(expected);
  });

  it.each(['', 'abc', '3.999', '1e5', 'Rs 100', '--1'])('refuses %j', (input) => {
    expect(parseRupees(input)).toBeNull();
  });
});

describe('relativeDays', () => {
  const now = new Date('2026-12-07T12:00:00Z');

  it.each([
    ['2026-12-07T15:00:00Z', 'today'],
    ['2026-12-08T12:00:00Z', 'in 1 day'],
    ['2026-12-10T12:00:00Z', 'in 3 days'],
    ['2026-12-06T12:00:00Z', '1 day ago'],
    ['2026-12-01T12:00:00Z', '6 days ago'],
  ])('%s is %s', (value, expected) => {
    expect(relativeDays(new Date(value), now)).toBe(expected);
  });

  it('shows a dash for no date', () => {
    expect(relativeDays(null, now)).toBe('—');
  });
});

describe('labels', () => {
  it('calls a business without a plan legacy Pro', () => {
    expect(planLabel(null)).toBe('Pro (legacy)');
    expect(planLabel('growth')).toBe('Growth');
  });

  it('dates in Pakistan time', () => {
    // 20:00 UTC on the 7th is already the 8th in Karachi.
    expect(date(new Date('2026-12-07T20:00:00Z'))).toBe('8 Dec 2026');
    expect(date(null)).toBe('—');
  });

  it.each([
    ['ready', 'good'],
    ['disconnected', 'bad'],
    ['failed', 'bad'],
    ['qr_ready', 'warn'],
  ])('WhatsApp %s is %s', (status, tone) => {
    expect(whatsappTone(status)).toBe(tone);
  });
});
