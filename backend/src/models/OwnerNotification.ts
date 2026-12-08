import { Schema, model, type InferSchemaType } from 'mongoose';

/** How long the inbox keeps a notification. Older ones are removed by the TTL index below. */
export const INBOX_RETENTION_DAYS = 90;

/**
 * One notification Scalivo sent to a business's owners: the inbox behind the push.
 *
 * A push is gone once it is swiped away, and an owner with no registered phone
 * (or a server with no Firebase credential) never sees one at all. So every call
 * to pushToOwners also writes one of these, BEFORE it tries Firebase. The inbox
 * is the record, the push is the doorbell.
 *
 * One document per push, not one per owner: a business with two owners gets one
 * row, and `readBy` holds who has read it, so one owner reading it does not mark
 * it read for the other.
 */
const ownerNotificationSchema = new Schema(
  {
    businessId: { type: String, required: true },
    kind: { type: String, default: null },
    title: { type: String, required: true },
    body: { type: String, required: true },
    channel: { type: String, required: true },
    route: { type: String, default: null },
    bookingId: { type: String, default: null },
    clientId: { type: String, default: null },
    startsAt: { type: Date, default: null },
    /** User ids that have read it. */
    readBy: { type: [String], default: [] },
    createdAt: { type: Date, default: () => new Date() },
  },
  { versionKey: false },
);

// The inbox query: newest first within a business, paged by _id.
ownerNotificationSchema.index({ businessId: 1, _id: -1 });
ownerNotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: INBOX_RETENTION_DAYS * 24 * 60 * 60 });

export type OwnerNotificationDoc = InferSchemaType<typeof ownerNotificationSchema>;
export const OwnerNotification = model('OwnerNotification', ownerNotificationSchema);
