import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/businesses/abc' }));
vi.mock('@/lib/actions', () => ({ changePlan: vi.fn(), signOut: vi.fn() }));

const { Nav, isActive } = await import('@/components/nav');
const { PlanForm } = await import('@/components/plan-form');
const { Pagination } = await import('@/components/ui');

describe('navigation', () => {
  it.each([
    ['/', '/', true],
    ['/', '/businesses', false],
    ['/businesses', '/businesses/abc', true],
    ['/businesses', '/businesses-old', false],
  ])('%s is active on %s: %s', (href, path, expected) => {
    expect(isActive(href, path)).toBe(expected);
  });

  it('marks the current section for screen readers', () => {
    render(<Nav />);
    expect(screen.getByRole('link', { name: 'Businesses' }).getAttribute('aria-current')).toBe('page');
    expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBeNull();
  });
});

describe('plan form', () => {
  it('asks for trial days only when extending', () => {
    render(<PlanForm businessId="b1" currentPlan="growth" />);
    expect(screen.queryByLabelText('Trial days from today')).toBeNull();
    fireEvent.change(screen.getByLabelText('Trial'), { target: { value: 'extend' } });
    expect(screen.getByLabelText('Trial days from today')).toBeTruthy();
  });

  it('starts on the current plan', () => {
    render(<PlanForm businessId="b1" currentPlan="growth" />);
    expect((screen.getByLabelText('Plan') as HTMLSelectElement).value).toBe('growth');
  });
});

describe('pagination', () => {
  it('shows nothing for a single page', () => {
    const { container } = render(<Pagination page={1} pageSize={25} total={10} href={(p) => `/x?page=${p}`} />);
    expect(container.textContent).toBe('');
  });

  it('links to the neighbouring pages', () => {
    render(<Pagination page={2} pageSize={25} total={80} href={(p) => `/x?page=${p}`} />);
    expect(screen.getByRole('link', { name: 'Previous' }).getAttribute('href')).toBe('/x?page=1');
    expect(screen.getByRole('link', { name: 'Next' }).getAttribute('href')).toBe('/x?page=3');
    expect(screen.getByText(/Page 2 of 4/)).toBeTruthy();
  });
});
