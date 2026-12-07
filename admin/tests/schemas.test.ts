import { describe, expect, it } from 'vitest';
import { businessDetailSchema, businessListSchema, reviewListSchema } from '@/lib/schemas';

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
      payments: [],
      actions: [{ id: 'a1', adminId: 'u1', action: 'plan.change', businessId: 'b1', targetId: null, reason: 'Paid', detail: null, createdAt: '2026-12-07T00:00:00.000Z' }],
    });
    expect(parsed.plan?.usage.bookings).toBe(12);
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
