import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ usePathname: () => '/businesses/abc' }));
vi.mock('@/lib/actions', () => ({
  changePlan: vi.fn(),
  signOut: vi.fn(),
  mergeCustomers: vi.fn(),
  issuePasswordLink: vi.fn(),
  setOwnerAccess: vi.fn(),
}));

const { Nav, isActive } = await import('@/components/nav');
const { PlanForm } = await import('@/components/plan-form');
const { Pagination } = await import('@/components/ui');
const { MergeForm } = await import('@/components/merge-form');
const { OwnerAccessForm, PasswordLinkForm } = await import('@/components/owner-forms');
const { OneTimeLink } = await import('@/components/one-time-link');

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

  it('links to the weekly review without confusing it with customer reviews', () => {
    render(<Nav />);
    expect(screen.getByRole('link', { name: 'Weekly review' }).getAttribute('href')).toBe('/review');
    expect(isActive('/reviews', '/review')).toBe(false);
    expect(isActive('/review', '/reviews')).toBe(false);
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

describe('owner forms', () => {
  it('give each reason field its own label on the same page', () => {
    render(
      <>
        <PasswordLinkForm businessId="b1" ownerId="u1" />
        <OwnerAccessForm businessId="b1" ownerId="u1" disabled={false} />
      </>,
    );
    const ids = ['Reason for the password link', 'Reason for disabling'].map((label) => screen.getByLabelText(label).id);
    expect(new Set(ids).size).toBe(2);
    expect(screen.getByRole('button', { name: 'Disable account' })).toBeTruthy();
    expect(screen.getByText(/Never for non-payment/)).toBeTruthy();
  });

  it('offers re-enabling for a disabled account', () => {
    render(<OwnerAccessForm businessId="b1" ownerId="u1" disabled />);
    expect(screen.getByRole('button', { name: 'Re-enable account' })).toBeTruthy();
  });

  it('shows a one-time link with when it stops working', () => {
    render(<OneTimeLink link={{ url: 'http://web.test/reset-password#token=abc', expiresAt: '2026-12-07T10:00:00.000Z' }} />);
    expect((screen.getByLabelText('One-time link') as HTMLInputElement).value).toBe('http://web.test/reset-password#token=abc');
    expect(screen.getByText(/Works once, until 7 Dec, 15:00/)).toBeTruthy();
  });
});

describe('merge form', () => {
  it('names each customer on its keep and duplicate choices', () => {
    const customer = (clientId: string, name: string | null, phone: string | null) => ({
      clientId,
      name,
      phone,
      totalVisits: 2,
      lastBookingAt: null,
      marketingOptOut: false,
      createdAt: new Date('2026-01-01'),
    });
    render(<MergeForm businessId="b1" customers={[customer('c1', 'Zara', '923001234567'), customer('c2', null, '923011234567')]} />);
    expect(screen.getByLabelText('Keep Zara')).toBeTruthy();
    expect(screen.getByLabelText('Merge 923011234567 into the kept customer')).toBeTruthy();
    expect(screen.getByText('+923001234567')).toBeTruthy();
  });
});
