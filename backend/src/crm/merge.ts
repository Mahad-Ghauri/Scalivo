import mongoose from 'mongoose';
import { AppointmentHolder } from '../models/AppointmentHolder.js';
import { Booking } from '../models/Booking.js';
import { ClientProfile } from '../models/ClientProfile.js';
import { FlowRun } from '../models/FlowRun.js';
import { LoyaltyEarned } from '../models/LoyaltyEarned.js';
import { LoyaltyRedemption } from '../models/LoyaltyRedemption.js';
import { Notification } from '../models/Notification.js';
import { Review } from '../models/Review.js';
import { recomputeProfile } from './profile.js';

type Imported = {
  visits: number;
  spendMinor: number;
  firstVisitAt?: Date | null | undefined;
  lastVisitAt?: Date | null | undefined;
  importedAt: Date;
};

const earliest = (a: Date | null | undefined, b: Date | null | undefined) => (a && b ? (a < b ? a : b) : (a ?? b ?? null));
const latest = (a: Date | null | undefined, b: Date | null | undefined) => (a && b ? (a > b ? a : b) : (a ?? b ?? null));

function combineImported(a: Imported | null | undefined, b: Imported | null | undefined): Imported | null {
  if (!a || !b) return a ?? b ?? null;
  return {
    visits: a.visits + b.visits,
    spendMinor: a.spendMinor + b.spendMinor,
    firstVisitAt: earliest(a.firstVisitAt, b.firstVisitAt),
    lastVisitAt: latest(a.lastVisitAt, b.lastVisitAt),
    importedAt: latest(a.importedAt, b.importedAt)!,
  };
}

/**
 * Folds one customer of a business into another, for the duplicate a
 * customer creates by messaging from a second number (admin §8).
 *
 * Within this business only, in one transaction: the duplicate's bookings,
 * reviews, family members, messages and flow runs move to the kept client,
 * its notes are appended, an opt-out on either side wins, and its profile is
 * deleted before the kept one is recomputed.
 *
 * Deliberately left alone:
 *  - the global Client records, which other businesses may share;
 *  - the payments ledger in Postgres, which is append-only;
 * so a later message from the duplicate's number starts a new profile.
 *
 * Returns null when either client has no profile in this business.
 */
export async function mergeClients(businessId: string, keepId: string, mergeId: string) {
  const session = await mongoose.startSession();
  const moved: Record<string, number> = {};
  let found = false;
  try {
    // Operations within one transaction run one at a time; the driver does
    // not allow them to overlap. The callback may be retried, so it starts clean.
    await session.withTransaction(async () => {
      found = false;
      const keep = await ClientProfile.findOne({ businessId, clientId: keepId }).session(session).lean();
      const merge = await ClientProfile.findOne({ businessId, clientId: mergeId }).session(session).lean();
      if (!keep || !merge) return;
      found = true;

      const scope = { businessId, clientId: mergeId };
      const reassign = { $set: { clientId: keepId } };
      for (const [name, Model] of [
        ['bookings', Booking],
        ['reviews', Review],
        ['holders', AppointmentHolder],
        ['notifications', Notification],
        ['flowRuns', FlowRun],
        ['loyaltyRedemptions', LoyaltyRedemption],
      ] as const) {
        moved[name] = (await (Model as typeof Booking).updateMany(scope, reassign, { session })).modifiedCount;
      }

      const optedOut = keep.marketingOptOut || merge.marketingOptOut;
      await ClientProfile.updateOne(
        { businessId, clientId: keepId },
        {
          $set: {
            notes: [keep.notes, merge.notes].filter((n) => n?.trim()).join('\n\n'),
            marketingOptOut: optedOut,
            marketingOptOutAt: optedOut ? earliest(keep.marketingOptOutAt, merge.marketingOptOutAt) : null,
            lastMarketingMessageAt: latest(keep.lastMarketingMessageAt, merge.lastMarketingMessageAt),
            imported: combineImported(keep.imported, merge.imported),
          },
          // Their redeemed points come with the redemptions moved above.
          $inc: { loyaltyRedeemedPoints: merge.loyaltyRedeemedPoints ?? 0 },
        },
        { session },
      );
      // "You've earned" claims are keyed per customer; the duplicate's would
      // collide with the kept customer's, and they are only a dedupe record.
      await LoyaltyEarned.deleteMany(scope, { session });
      await ClientProfile.deleteOne({ businessId, clientId: mergeId }, { session });
      await recomputeProfile(businessId, keepId, session);
    });
  } finally {
    await session.endSession();
  }
  return found ? moved : null;
}
