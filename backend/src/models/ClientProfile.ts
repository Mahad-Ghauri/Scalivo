import { Schema, model } from 'mongoose';

/**
 * One person's relationship with ONE business.
 *
 * The split from `Client` is a tenancy boundary, not normalisation. A Client is
 * a person, global across the platform — the same phone number books a salon on
 * Tuesday and a gym on Thursday. Spend, visit history, tags and the owner's
 * notes belong to a relationship, and putting them on the Client would let one
 * salon read another's notes about a customer they share.
 *
 * Every numeric field here is a CACHE of what the Booking collection already
 * says. That is deliberate — the owner opens a profile seconds after a booking
 * lands, and an aggregation over every booking for every profile view is a
 * query that gets slower for exactly the businesses doing best. recompute() in
 * crm/profile.ts rebuilds any of it from the bookings, which is what makes the
 * cache safe to keep.
 *
 * Tags are NOT stored. See crm/tags.ts: LAPSED is a function of elapsed time,
 * and nothing happens when a customer stops coming — there is no event to hook.
 * A stored tag would be wrong from the moment it was written.
 */
const clientProfileSchema = new Schema(
  {
    businessId: { type: String, required: true },
    clientId: { type: String, required: true },

    /** COMPLETED bookings only. A booking that was made is not a visit. */
    totalVisits: { type: Number, default: 0 },
    noShows: { type: Number, default: 0 },
    cancellations: { type: Number, default: 0 },

    /** Sum of priceMinor over completed bookings, in paisa. */
    lifetimeSpendMinor: { type: Number, default: 0 },

    firstVisitAt: { type: Date, default: null },
    lastVisitAt: { type: Date, default: null },

    /**
     * The last time they booked ANYTHING, including a future appointment.
     *
     * Distinct from lastVisitAt and load-bearing: someone who booked yesterday
     * for next month has not visited, but is obviously not at risk of lapsing.
     */
    lastBookingAt: { type: Date, default: null },

    /** Counts by id, so "usual service" and "their stylist" are one read. */
    serviceCounts: { type: Map, of: Number, default: () => new Map<string, number>() },
    staffCounts: { type: Map, of: Number, default: () => new Map<string, number>() },

    /**
     * Loyalty points spent on rewards (3.5). NOT a cache: earned points derive
     * from `lifetimeSpendMinor`, but redemptions exist nowhere else in summary,
     * so recompute() leaves this alone. It moves only together with a
     * LoyaltyRedemption row, in one transaction (loyalty/service.ts).
     */
    loyaltyRedeemedPoints: { type: Number, default: 0 },

    /** The one manual field in the whole CRM. */
    notes: { type: String, default: '' },

    /**
     * The credential for this customer's own page (3.3) — `/me/<meToken>`.
     *
     * On the PROFILE rather than the Client, which is the whole security model:
     * a token is a key to one relationship, so the link a salon sent can only
     * ever open that salon's page. Putting it on the person would make one
     * leaked URL a key to every business they have ever booked.
     *
     * Absent until something needs it (me/token.ts mints it lazily), so no
     * migration and no token minted for a profile nobody ever messages.
     */
    meToken: { type: String, default: null },
    meTokenExpiresAt: { type: Date, default: null },

    /**
     * STOP, scoped to THIS business.
     *
     * Per-business because a customer silencing one salon's offers has not
     * asked to be silenced by every business on the platform — and because the
     * opt-out has to survive them being a happy customer somewhere else.
     */
    marketingOptOut: { type: Boolean, default: false },

    /**
     * When they said STOP. Null while they are opted in.
     *
     * A timestamp rather than just the flag, because §6.3 asks for opted-out as a
     * campaign OUTCOME, and a flag cannot say which message provoked it. Without
     * this, every campaign after the one that upset somebody would keep counting
     * their opt-out as its own.
     */
    marketingOptOutAt: { type: Date, default: null },

    /**
     * The last unsolicited message of any kind — nudge or broadcast.
     *
     * The over-messaging guard (§6.5) reads this, which is why it is one field
     * and not one per campaign: a customer targeted by three campaigns in a month
     * must hear once, and each campaign counting only its own sends is how all
     * three arrive.
     */
    lastMarketingMessageAt: { type: Date, default: null },

    /**
     * History from before Scalivo, as the owner's CSV stated it (2.7).
     *
     * Kept apart from the counters because the counters are a cache of the
     * Booking collection, and recompute() rebuilds them from bookings alone —
     * folding the import straight into totalVisits would let the first
     * recompute quietly erase a customer's twelve pre-Scalivo visits. Recompute
     * adds this back on instead, so it survives and re-importing REPLACES it
     * rather than doubling it.
     */
    imported: {
      type: {
        visits: { type: Number, default: 0 },
        spendMinor: { type: Number, default: 0 },
        firstVisitAt: { type: Date, default: null },
        lastVisitAt: { type: Date, default: null },
        importedAt: { type: Date, required: true },
        _id: false,
      },
      default: null,
    },
  },
  { timestamps: true },
);

/**
 * One profile per person per business. Unique rather than merely indexed: two
 * rows would split a customer's history in half, and each half would look like
 * a quieter customer than they are.
 */
clientProfileSchema.index({ businessId: 1, clientId: 1 }, { unique: true });

/** The CRM list: a business's customers, most recently active first. */
clientProfileSchema.index({ businessId: 1, lastBookingAt: -1, _id: 1 });
clientProfileSchema.index({ businessId: 1, lastVisitAt: 1 });

/**
 * The lookup the customer's page does on every load, and the guard against two
 * profiles sharing a token.
 *
 * Partial rather than sparse, for the reason spelled out on `Client.phone`:
 * `default: null` means the key is always present, and a sparse index would
 * index every null and collide on the second profile without a token.
 */
clientProfileSchema.index(
  { meToken: 1 },
  { unique: true, partialFilterExpression: { meToken: { $type: 'string' } } },
);

export const ClientProfile = model('ClientProfile', clientProfileSchema);
