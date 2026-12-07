import { describe, expect, it } from 'vitest';
import { listHref, pageParam } from '@/lib/links';

describe('listHref', () => {
  it('drops defaults so URLs stay short', () => {
    expect(listHref('/businesses', { q: '', filter: 'all', page: 1 })).toBe('/businesses');
  });

  it('keeps filters and encodes the search text', () => {
    expect(listHref('/businesses', { q: 'Glow & Co', filter: 'overdue', page: 3 })).toBe(
      '/businesses?q=Glow+%26+Co&filter=overdue&page=3',
    );
  });
});

describe('pageParam', () => {
  it.each([
    [undefined, 1],
    ['2', 2],
    ['0', 1],
    ['-4', 1],
    ['1.5', 1],
    ['abc', 1],
  ])('%j is page %i', (input, expected) => {
    expect(pageParam(input)).toBe(expected);
  });
});
