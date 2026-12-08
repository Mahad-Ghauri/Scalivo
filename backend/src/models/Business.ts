import { Schema, model } from 'mongoose';
import {
  PLAN,
  DEFAULT_BRIEFING_HOUR,
  DEFAULT_BOOKING_HORIZON_DAYS,
  DEFAULT_MIN_NOTICE_MINUTES,
  DEFAULT_REMINDER_LEAD_MINUTES,
  DEFAULT_SLOT_INCREMENT_MINUTES,
  SESSION_INTENT,
  SESSION_STATUS,
} from '@scalivo/shared';

const businessSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    category: { type: String, required: true },

    /** Free text for now. The marketplace will need this normalised; signup won't. */
    city: { type: String, default: null },

    /** IANA zone. Every displayed time converts through this, never the server's. */
    timezone: { type: String, default: 'Asia/Karachi' },
    slotIncrementMinutes: { type: Number, default: DEFAULT_SLOT_INCREMENT_MINUTES },
    bookingConfigRevision: { type: Number, default: 0 },
    bookingFence: { type: Number, default: 0 },

    /**
     * Booking window. Without a floor the 09:00 slot is still offerable at
     * 08:58; without a ceiling "next free slot" scans forever on a full diary.
     */
    minNoticeMinutes: { type: Number, default: DEFAULT_MIN_NOTICE_MINUTES },
    bookingHorizonDays: { type: Number, default: DEFAULT_BOOKING_HORIZON_DAYS },

    /**
     * The secret iCal subscription link (export/ical.ts). Only a SHA-256 of the
     * token is stored: the link is the credential, a calendar app cannot log in,
     * and a database leak must not hand out every business's appointment list.
     * Rotating replaces the hash; revoking nulls it.
     */
    calendarFeed: {
      tokenHash: { type: String, default: null, select: false },
      createdAt: { type: Date, default: null },
    },

    whatsapp: {
      sessionId: { type: String, index: true },
      status: {
        type: String,
        enum: Object.values(SESSION_STATUS),
        default: SESSION_STATUS.CREATED,
      },

      /**
       * What we believe should be happening. Without it, Session Health cannot
       * tell a qr_ready we caused by linking a business from one meaning the
       * session just died — they are the same event.
       */
      intent: {
        type: String,
        enum: Object.values(SESSION_INTENT),
        default: SESSION_INTENT.STOPPED,
      },

      lastStatusChange: { type: Date, default: Date.now },

      /** When the owner was last told. Backs the alert cooldown across restarts. */
      lastAlertAt: { type: Date, default: null },
      /**
       * When the owner was told it is back. Set only after an alarm, so "back
       * online" is sent once per outage the owner actually heard about.
       */
      alarmClearedAt: { type: Date, default: null },
      lastInboundAt: { type: Date, default: null },
      reconnectAttempts: { type: Number, default: 0 },

      /** One scoped OpenWA key per business, never the shared admin key. */
      apiKeyRef: { type: String, default: null, select: false },

      /**
       * The linked number, E.164 without '+', cached from the gateway.
       *
       * For building the wa.me link an owner puts on a poster — NOT a liveness
       * signal. FINDING #2: a dead session still reports its original phone.
       */
      phone: { type: String, default: null },
    },

    reminders: {
      /**
       * Off is a real choice, not a broken install. A business whose customers
       * all walk in has nothing to remind anyone about, and a reminder they did
       * not ask for reads as spam on the one channel they cannot afford to be
       * reported on.
       */
      enabled: { type: Boolean, default: true },

      /**
       * Minutes before the appointment, one entry per reminder.
       *
       * An array rather than a single number because the two businesses this is
       * being built for want different things and both are ordinary: a salon
       * reminds the day before, a gym class two hours ahead. Each entry gets its
       * own dedupe claim, so adding one later starts reminding without
       * re-reminding anybody about what has already gone out.
       */
      leadMinutes: {
        type: [Number],
        default: () => [...DEFAULT_REMINDER_LEAD_MINUTES],
      },

      /**
       * Tell the owner when a reminded customer has not confirmed, or when the
       * reminder never reached them. The alert is the point of asking "reply 1":
       * an unanswered reminder is a likely no-show the owner can still phone.
       */
      escalate: { type: Boolean, default: true },

      /** How long before the appointment silence becomes an alert. */
      escalateMinutesBefore: { type: Number, default: 180 },
    },

    retention: {
      /**
       * The automatic rebooking nudges (SPEC §6.1).
       *
       * On by default, which is only defensible because of the lateness bound in
       * NUDGE_MAX_LATE_DAYS: switching this on cannot message everyone who has
       * ever drifted, only those who crossed their own return window in the last
       * three weeks. Without that bound the default would have to be off, and a
       * retention feature nobody switches on is a retention feature that does
       * not exist.
       *
       * Off is still a real choice, exactly as it is for reminders — a business
       * whose owner would rather phone people themselves is not misconfigured.
       */
      nudges: { type: Boolean, default: true },
    },

    /**
     * The agent (SPEC §11) — the daily briefing, the Monday summary, the alerts.
     *
     * On by default like the nudges, and for a weaker-looking but sufficient
     * reason: nothing here reaches a customer. The worst an unwanted briefing
     * costs is a notification the owner turns off, which is not the same class of
     * mistake as an unwanted message to somebody's phone.
     */
    agent: {
      briefings: { type: Boolean, default: true },

      /**
       * Business-local hour for the daily briefing, bounded by
       * BRIEFING_HOUR_RANGE at the route. A salon that opens at noon does not
       * want 7am, and the owner of a gym that opens at six wants it earlier than
       * the spec's default.
       */
      hour: { type: Number, default: DEFAULT_BRIEFING_HOUR },

      /** See AgentSettings.whatsappTo — why this is null by default. */
      whatsappTo: { type: String, default: null },
    },

    /** Hidden from the marketplace until the minimum profile fields are set. */
    published: { type: Boolean, default: false },

    /**
     * Loyalty (3.5): points earned per Rs 100 of completed spend. Owner-only.
     * Balances are derived from it, so changing it re-derives every balance.
     */
    loyalty: {
      type: { pointsPer100: { type: Number, default: 1, min: 1, max: 100 }, _id: false },
      default: () => ({ pointsPer100: 1 }),
    },

    /**
     * Subscription (shared/constants/plans.ts). `null` means the business predates
     * plans and is treated as Pro, which is why there is no 'growth' default:
     * a default would silently downgrade every existing business on read.
     * Billing is manual for now: an admin or `npm run set-plan` changes it.
     */
    plan: { type: String, enum: [...Object.values(PLAN), null], default: null },
    /** Pro until this instant, whatever `plan` says. */
    trialEndsAt: { type: Date, default: null },
    planUpdatedAt: { type: Date, default: null },
    /** End of the last period a recorded subscription payment covers. */
    paidUntil: { type: Date, default: null },
    /**
     * The `paidUntil` each renewal reminder was last sent for (billing/renewals.ts),
     * so each stage goes once per paid period and again after the next payment.
     */
    renewalReminders: {
      type: { due: { type: Date, default: null }, grace: { type: Date, default: null }, _id: false },
      default: () => ({ due: null, grace: null }),
    },
    /**
     * Owner pushes from billing/lifecycle.ts, each sent once: the trial stages
     * store the `trialEndsAt` they were sent for (an extended trial warns again),
     * the allowance stages the month label ("2026-12"), setup the time it went.
     */
    accountNotices: {
      type: {
        trialThreeDays: { type: Date, default: null },
        trialOneDay: { type: Date, default: null },
        trialEnded: { type: Date, default: null },
        allowance80: { type: String, default: null },
        allowance100: { type: String, default: null },
        setupDay1: { type: Date, default: null },
        setupDay3: { type: Date, default: null },
        _id: false,
      },
      default: () => ({}),
    },
    /**
     * Set when an admin takes the listing down (fake, offensive, impersonating).
     * While set, the owner cannot republish; only an admin can restore it.
     */
    listingRemoved: {
      type: new Schema({ at: { type: Date, required: true }, reason: { type: String, required: true } }, { _id: false }),
      default: null,
    },

    /**
     * Grow's listing boost (SPEC §10). An expiry rather than a flag, so a boost
     * ends on its own: nothing has to remember to switch it off, and an owner
     * who forgets it is on is not featured forever.
     */
    boost: {
      until: { type: Date, default: null },
    },

    /**
     * What the public profile page shows. Presentation only — nothing here is
     * read by booking, availability or messaging, and all of it is optional so
     * an unpublished business need not fill any of it in.
     */
    profile: {
      tagline: { type: String, default: '' },
      about: { type: String, default: '' },
      neighbourhood: { type: String, default: null },
      addressLine: { type: String, default: null },
      logoUrl: { type: String, default: null },
      coverUrl: { type: String, default: null },
      /** 2.1's bounded customisation: one accent colour, as '#rrggbb'. */
      themeColor: { type: String, default: null },
      gallery: {
        type: [
          {
            url: { type: String, required: true },
            alt: { type: String, required: true },
            /** Set for uploaded photos (StoredImage.imageId); absent for pasted links. */
            imageId: { type: String, default: null },
            _id: false,
          },
        ],
        default: [],
      },
    },
  },
  { timestamps: true },
);

// Partial, not sparse: the field defaults to null, and a sparse unique index
// still indexes nulls — every business without a feed would collide.
businessSchema.index(
  { 'calendarFeed.tokenHash': 1 },
  { unique: true, partialFilterExpression: { 'calendarFeed.tokenHash': { $type: 'string' } } },
);

export const Business = model('Business', businessSchema);
