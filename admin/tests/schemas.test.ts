import { describe, expect, it } from 'vitest';
import { businessDetailSchema, businessListSchema, overviewSchema, reviewListSchema, weeklyReviewSchema } from '@/lib/schemas';

const business = {
  id: 'b1',
  name: 'Glow Studio',
  slug: 'glow-studio',
  category: 'salon',
  city: 'Lahore',
  plan: 'growth',
  trialEndsAt: '2026-12-10T00:00:00.000Z',
  paidUntil: null,
  published: true,
  listingRemoved: null,
  whatsappStatus: 'ready',
  whatsappSince: '2026-12-01T00:00:00.000Z',
  owner: { email: 'owner@example.test', name: 'Hina' },
  createdAt: '2026-11-01T00:00:00.000Z',
};

describe('response schemas', () => {
  it('reads a business list and turns dates into Dates', () => {
    const parsed = businessListSchema.parse({ businesses: [business], page: 1, pageSize: 25, total: 1 });
    expect(parsed.businesses[0]!.trialEndsAt).toBeInstanceOf(Date);
    expect(parsed.businesses[0]!.paidUntil).toBeNull();
  });

  it('accepts a legacy business with no plan and no owner', () => {
    expect(() =>
      businessListSchema.parse({ businesses: [{ ...business, plan: null, owner: null }], page: 1, pageSize: 25, total: 1 }),
    ).not.toThrow();
  });

  it('refuses a shape it does not know', () => {
    expect(() => businessListSchema.parse({ businesses: [{ ...business, plan: 'enterprise' }], page: 1, pageSize: 25, total: 1 })).toThrow();
  });

  it('reads a business detail with plan usage', () => {
    const parsed = businessDetailSchema.parse({
      business,
      plan: {
        plan: 'growth',
        effectivePlan: 'pro',
        trialEndsAt: business.trialEndsAt,
        trialActive: true,
        usage: { month: '2026-12', bookings: 12, campaignMessages: 0, activeStaff: 2 },
        overBookingAllowance: false,
        limits: { staff: 5 },
      },
      owners: [{ id: 'u2', email: 'o@example.test', name: null, disabled: { at: '2026-12-01T00:00:00.000Z', reason: 'Fraud' }, createdAt: '2026-01-01T00:00:00.000Z' }],
      payments: [],
      actions: [{ id: 'a1', adminId: 'u1', action: 'plan.change', businessId: 'b1', targetId: null, reason: 'Paid', detail: null, createdAt: '2026-12-07T00:00:00.000Z' }],
    });
    expect(parsed.plan?.usage.bookings).toBe(12);
    expect(parsed.owners[0]?.disabled?.at).toBeInstanceOf(Date);
    expect(parsed.renewal).toBeNull();
  });

  it('reads renewal fields on a business and its detail', () => {
    const row = businessListSchema.parse({
      businesses: [
        {
          ...business,
          paidUntil: '2026-12-20T18:59:59.000Z',
          whatsappPhone: '923001234567',
          renewalReminders: { due: '2026-12-20T18:59:59.000Z', grace: null },
        },
      ],
      page: 1,
      pageSize: 25,
      total: 1,
    }).businesses[0]!;
    expect(row.whatsappPhone).toBe('923001234567');
    expect(row.renewalReminders?.due).toBeInstanceOf(Date);
    expect(row.renewalReminders?.grace).toBeNull();
    // Older API answers without the fields still parse.
    expect(businessListSchema.parse({ businesses: [business], page: 1, pageSize: 25, total: 1 }).businesses[0]!.whatsappPhone).toBeNull();

    const detail = businessDetailSchema.parse({ business, owners: [], renewal: { amountMinor: 399_900 }, plan: null, payments: [], actions: [] });
    expect(detail.renewal?.amountMinor).toBe(399_900);
  });

  it('reads the overview renewal counts', () => {
    const o = overviewSchema.parse({ businesses: 3, whatsappDown: 0, trialsEnding: 1, overdue: 1, lowReviewsThisWeek: 0, renewalsDue: 2, inGrace: 1 });
    expect([o.renewalsDue, o.inGrace]).toEqual([2, 1]);
  });

  it('reads the weekly review, including deleted businesses', () => {
    const r = weeklyReviewSchema.parse({
      days: 7,
      since: '2026-12-01T00:00:00.000Z',
      failedMessages: [{ businessId: 'b1', businessName: null, count: 4, lastError: 'not on WhatsApp', lastAt: '2026-12-07T09:00:00.000Z' }],
      unconfirmedBookings: [{ businessId: 'b1', businessName: 'Glow', unconfirmed: 3, undelivered: 1, noShows: 1 }],
      overAllowance: [{ businessId: 'b2', businessName: 'Fit', plan: 'growth', bookings: 420, allowance: 400, month: '2026-12' }],
      graceEnded: [{ businessId: 'b3', businessName: 'Clinic', plan: 'pro', paidUntil: '2026-11-20T00:00:00.000Z' }],
    });
    expect(r.since).toBeInstanceOf(Date);
    expect(r.failedMessages[0]!.businessName).toBeNull();
    expect(r.graceEnded[0]!.paidUntil).toBeInstanceOf(Date);
  });

  it('refuses a review rating outside 1 to 5', () => {
    const review = {
      id: 'r1',
      businessId: 'b1',
      businessName: 'Glow',
      authorName: 'Sara',
      rating: 6,
      comment: '',
      serviceName: null,
      published: false,
      hiddenByAdmin: null,
      createdAt: '2026-12-07T00:00:00.000Z',
    };
    expect(() => reviewListSchema.parse({ reviews: [review], page: 1, pageSize: 25, total: 1 })).toThrow();
  });
});
