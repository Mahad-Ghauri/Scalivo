import {
  BRIEFING_DETAIL,
  BRIEFING_FREQUENCY,
  BRIEFING_KIND,
  BRIEFING_PREVIEW_CHARS,
  BRIEFING_READ_VIA,
  type AgentLearning,
  type BriefingAdaptationChange,
  type BriefingCadence,
  type BriefingDetail,
  type BriefingDetailLevel,
  type BriefingEngagementStats,
  type BriefingFrequency,
  type DailyFacts,
} from '@scalivo/shared';
import { AgentProfile } from '../models/AgentProfile.js';
import { Briefing } from '../models/Briefing.js';

/**
 * The Learning Layer — plan 3.4: "track engagement, adjust frequency/detail".
 *
 * Rules, not a model, and on purpose: every switch it makes has to be one an
 * owner can be told in a sentence ("10 of your last 14 went unopened"), and a
 * threshold is a sentence where a learned weight is not.
 *
 * ── What it measures (all gestures, never page renders) ──────────────────────
 *
 *   opened    `readAt`  — "Mark as read", a link followed, "Show more", or the
 *                         notification tapped (`readVia: 'push'`).
 *   expanded  `expandedAt` — "Show more" on a folded body.
 *   acted     `actedAt` — one of the briefing's links followed.
 *
 * A briefing only counts once it is SETTLED: opened, or sent at least
 * SETTLE_HOURS ago. This morning's briefing, unopened at 07:05, is not yet
 * evidence of anything.
 *
 * Known blind spot, stated rather than hidden: an owner who reads the whole
 * briefing in the notification shade and swipes it away looks, from here, like
 * one who ignored it. That is why every switch is announced on the briefings
 * screen with a way to undo it, and why the owner can pin either setting.
 *
 * ── Frequency (daily ⇄ notable) ───────────────────────────────────────────────
 *
 *   daily → notable  when, over the last 14 settled MORNING briefings (needs at
 *                    least 10), fewer than 25% were opened.
 *   notable → daily  when 3 of the last 5 settled briefings of ANY kind were
 *                    opened. Any kind, because in notable mode there are few
 *                    mornings to open — the Monday summary and alerts are how
 *                    an owner who came back shows it.
 *
 *   Hysteresis: the way in also requires that the way out is false, so a state
 *   that satisfies both (3 opens, all recent, out of 14) stays where it is
 *   instead of flapping every tick.
 *
 *   In notable mode the morning briefing is sent only when `isNotableDay`. The
 *   Monday summary is always sent. Alerts are never touched by any of this.
 *
 * ── Detail (full ⇄ short) ─────────────────────────────────────────────────────
 *
 *   Only briefings that were FOLDED count — a short body has no "Show more", so
 *   not pressing it says nothing. Among opened daily/weekly briefings that were
 *   folded:
 *
 *   full → short  when, over the last 10 (needs at least 6), fewer than 20% were
 *                 expanded or acted on.
 *   short → full  when 2 of the last 5 were. A short briefing still carries the
 *                 full text behind "Show more", which is what makes recovery
 *                 observable at all.
 *
 *   Same hysteresis guard. Alerts are always full.
 *
 * Owner overrides (`frequency`/`detail` other than 'auto') freeze the learning
 * for that setting: it neither applies nor changes while pinned.
 */
export const LEARNING = {
  SETTLE_HOURS: 12,

  CADENCE_WINDOW: 14,
  CADENCE_MIN_SAMPLE: 10,
  NOTABLE_BELOW_RATE: 0.25,
  RECOVERY_WINDOW: 5,
  RECOVERY_OPENS: 3,

  DETAIL_WINDOW: 10,
  DETAIL_MIN_SAMPLE: 6,
  SHORT_BELOW_RATE: 0.2,
  FULL_RECOVERY_WINDOW: 5,
  FULL_RECOVERY_ENGAGED: 2,

  /** How far back the stats shown to the owner look. */
  STATS_DAYS: 30,
  /** Rows read per evaluation — comfortably more than 14 mornings plus Mondays and alerts. */
  SIGNAL_ROWS: 40,
  /** The audit trail is an explanation, not a log. */
  MAX_CHANGES: 20,
} as const;

/** What learning needs from a briefing. */
export interface Signal {
  kind: string;
  createdAt: Date;
  readAt: Date | null;
  readVia?: string | null;
  expandedAt?: Date | null;
  actedAt?: Date | null;
  body: string;
  fullBody?: string | null;
}

export interface Transition<T extends string> {
  to: T;
  reason: string;
}

const HOUR_MS = 3_600_000;

const opened = (row: Signal) => row.readAt !== null && row.readAt !== undefined;
const engaged = (row: Signal) => Boolean(row.expandedAt || row.actedAt);

export function settled(row: Signal, now: Date): boolean {
  return opened(row) || now.getTime() - row.createdAt.getTime() >= LEARNING.SETTLE_HOURS * HOUR_MS;
}

/** Did the app and dashboard fold this one behind "Show more"? */
export function folded(row: Pick<Signal, 'body' | 'fullBody'>): boolean {
  return Boolean(row.fullBody) || row.body.length > BRIEFING_PREVIEW_CHARS;
}

/**
 * A morning worth interrupting for, in notable mode.
 *
 * Something to decide: a booking still unconfirmed, or a first-time customer to
 * greet. An empty day is deliberately NOT on the list — the empty-day alert
 * looks further ahead, while there is still time to fill it, and alerts are
 * never suppressed.
 */
export function isNotableDay(facts: DailyFacts): boolean {
  return facts.unconfirmed > 0 || facts.firstTimers > 0;
}

/** Signals newest first. Returns the switch to make, or null to stay. */
export function nextCadence(
  current: BriefingCadence,
  signals: Signal[],
  now: Date,
): Transition<BriefingCadence> | null {
  const done = signals.filter((row) => settled(row, now));

  const recent = done.slice(0, LEARNING.RECOVERY_WINDOW);
  const recentOpens = recent.filter(opened).length;
  const recovered = recentOpens >= LEARNING.RECOVERY_OPENS;

  if (current === BRIEFING_FREQUENCY.NOTABLE) {
    return recovered
      ? {
          to: BRIEFING_FREQUENCY.DAILY,
          reason: `You opened ${recentOpens} of your last ${recent.length} summaries, so the morning summary comes every day again.`,
        }
      : null;
  }

  const mornings = done
    .filter((row) => row.kind === BRIEFING_KIND.DAILY)
    .slice(0, LEARNING.CADENCE_WINDOW);
  if (mornings.length < LEARNING.CADENCE_MIN_SAMPLE) return null;

  const opens = mornings.filter(opened).length;
  if (opens / mornings.length >= LEARNING.NOTABLE_BELOW_RATE || recovered) return null;

  return {
    to: BRIEFING_FREQUENCY.NOTABLE,
    reason:
      `${mornings.length - opens} of your last ${mornings.length} morning summaries went unopened, ` +
      'so they now come only on days with something to act on. ' +
      'The Monday summary and alerts are unchanged.',
  };
}

export function nextDetail(
  current: BriefingDetailLevel,
  signals: Signal[],
): Transition<BriefingDetailLevel> | null {
  // Opened implies settled, so no clock is needed here.
  const eligible = signals.filter(
    (row) => row.kind !== BRIEFING_KIND.ALERT && opened(row) && folded(row),
  );

  const recent = eligible.slice(0, LEARNING.FULL_RECOVERY_WINDOW);
  const recentEngaged = recent.filter(engaged).length;
  const wantsMore = recentEngaged >= LEARNING.FULL_RECOVERY_ENGAGED;

  if (current === BRIEFING_DETAIL.SHORT) {
    return wantsMore
      ? {
          to: BRIEFING_DETAIL.FULL,
          reason: `You opened the full text of ${recentEngaged} of your last ${recent.length} summaries, so they are back to full length.`,
        }
      : null;
  }

  const window = eligible.slice(0, LEARNING.DETAIL_WINDOW);
  if (window.length < LEARNING.DETAIL_MIN_SAMPLE) return null;

  const count = window.filter(engaged).length;
  if (count / window.length >= LEARNING.SHORT_BELOW_RATE || wantsMore) return null;

  return {
    to: BRIEFING_DETAIL.SHORT,
    reason:
      `You read ${window.length - count} of your last ${window.length} summaries without opening the full text, ` +
      'so they are now shorter. "Show more" still has everything.',
  };
}

export function engagementStats(signals: Signal[], now: Date): BriefingEngagementStats {
  const done = signals.filter((row) => settled(row, now));
  const read = done.filter(opened);

  const minutes = read
    .map((row) => (row.readAt!.getTime() - row.createdAt.getTime()) / 60_000)
    .filter((value) => value >= 0)
    .sort((a, b) => a - b);
  const middle = Math.floor(minutes.length / 2);
  const median =
    minutes.length === 0
      ? null
      : minutes.length % 2
        ? minutes[middle]!
        : (minutes[middle - 1]! + minutes[middle]!) / 2;

  return {
    days: LEARNING.STATS_DAYS,
    sent: done.length,
    opened: read.length,
    openRate: done.length === 0 ? null : read.length / done.length,
    fromPush: read.filter((row) => row.readVia === BRIEFING_READ_VIA.PUSH).length,
    medianMinutesToOpen: median === null ? null : Math.round(median),
    expanded: done.filter((row) => row.expandedAt).length,
    acted: done.filter((row) => row.actedAt).length,
  };
}

/* ------------------------------------------------------------- persistence */

interface ProfileShape {
  frequency?: string | null;
  detail?: string | null;
  learnedCadence?: string | null;
  learnedDetail?: string | null;
  changes?: {
    at: Date;
    field: string;
    from: string;
    to: string;
    reason: string;
    by: string;
  }[];
}

export interface Adaptation {
  cadence: BriefingCadence;
  detail: BriefingDetailLevel;
}

export function effective(profile: ProfileShape | null): Adaptation & {
  frequency: BriefingFrequency;
  detailSetting: BriefingDetail;
} {
  const frequency = (profile?.frequency ?? BRIEFING_FREQUENCY.AUTO) as BriefingFrequency;
  const detailSetting = (profile?.detail ?? BRIEFING_DETAIL.AUTO) as BriefingDetail;
  const learnedCadence = (profile?.learnedCadence ?? BRIEFING_FREQUENCY.DAILY) as BriefingCadence;
  const learnedDetail = (profile?.learnedDetail ?? BRIEFING_DETAIL.FULL) as BriefingDetailLevel;

  return {
    frequency,
    detailSetting,
    cadence: frequency === BRIEFING_FREQUENCY.AUTO ? learnedCadence : frequency,
    detail: detailSetting === BRIEFING_DETAIL.AUTO ? learnedDetail : detailSetting,
  };
}

const SIGNAL_FIELDS = 'kind createdAt readAt readVia expandedAt actedAt body fullBody';

async function signalsFor(businessId: string, since?: Date): Promise<Signal[]> {
  return Briefing.find({ businessId, ...(since && { createdAt: { $gte: since } }) })
    .sort({ createdAt: -1, _id: -1 })
    .limit(since ? 500 : LEARNING.SIGNAL_ROWS)
    .select(SIGNAL_FIELDS)
    .lean<Signal[]>();
}

/**
 * Re-learn and return what this morning should do.
 *
 * Called by the briefing pass just before it sends a morning or Monday
 * briefing. Idempotent: it changes state only when a rule fires, and a rule that
 * fired cannot fire again until new behaviour arrives (the hysteresis above).
 */
export async function adapt(businessId: string, now = new Date()): Promise<Adaptation> {
  const profile = await AgentProfile.findOneAndUpdate(
    { businessId },
    { $setOnInsert: { businessId } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  ).lean<ProfileShape>();

  const current = effective(profile);
  const signals = await signalsFor(businessId);
  const set: Record<string, string> = {};
  const changes: ProfileShape['changes'] = [];

  if (current.frequency === BRIEFING_FREQUENCY.AUTO) {
    const next = nextCadence(current.cadence, signals, now);
    if (next) {
      set.learnedCadence = next.to;
      changes.push({ at: now, field: 'frequency', from: current.cadence, to: next.to, reason: next.reason, by: 'learning' });
    }
  }

  if (current.detailSetting === BRIEFING_DETAIL.AUTO) {
    const next = nextDetail(current.detail, signals);
    if (next) {
      set.learnedDetail = next.to;
      changes.push({ at: now, field: 'detail', from: current.detail, to: next.to, reason: next.reason, by: 'learning' });
    }
  }

  if (changes.length === 0) return { cadence: current.cadence, detail: current.detail };

  // Conditional on the state this decision was made from, so two overlapping
  // passes cannot both record the same switch.
  await AgentProfile.updateOne(
    {
      businessId,
      learnedCadence: profile?.learnedCadence ?? BRIEFING_FREQUENCY.DAILY,
      learnedDetail: profile?.learnedDetail ?? BRIEFING_DETAIL.FULL,
    },
    { $set: set, $push: { changes: { $each: changes, $slice: -LEARNING.MAX_CHANGES } } },
  );

  return {
    cadence: (set.learnedCadence as BriefingCadence | undefined) ?? current.cadence,
    detail: (set.learnedDetail as BriefingDetailLevel | undefined) ?? current.detail,
  };
}

const FREQUENCY_WORDS: Record<BriefingFrequency, string> = {
  auto: 'automatic',
  daily: 'every day',
  notable: 'only when something is notable',
};
const DETAIL_WORDS: Record<BriefingDetail, string> = { auto: 'automatic', short: 'short', full: 'full' };

/** The owner pinning (or un-pinning) a setting. Recorded in the same trail. */
export async function setPreferences(
  businessId: string,
  change: { frequency?: BriefingFrequency | undefined; detail?: BriefingDetail | undefined },
  now = new Date(),
): Promise<void> {
  const profile = await AgentProfile.findOne({ businessId }).lean<ProfileShape>();
  const current = effective(profile);
  const set: Record<string, string> = {};
  const changes: ProfileShape['changes'] = [];

  if (change.frequency && change.frequency !== current.frequency) {
    set.frequency = change.frequency;
    changes.push({
      at: now,
      field: 'frequency',
      from: current.frequency,
      to: change.frequency,
      reason: `You set the morning summary to ${FREQUENCY_WORDS[change.frequency]}.`,
      by: 'owner',
    });
  }
  if (change.detail && change.detail !== current.detailSetting) {
    set.detail = change.detail;
    changes.push({
      at: now,
      field: 'detail',
      from: current.detailSetting,
      to: change.detail,
      reason: `You set summary length to ${DETAIL_WORDS[change.detail]}.`,
      by: 'owner',
    });
  }
  if (changes.length === 0) return;

  await AgentProfile.updateOne(
    { businessId },
    {
      $set: set,
      $push: { changes: { $each: changes, $slice: -LEARNING.MAX_CHANGES } },
      $setOnInsert: { businessId },
    },
    { upsert: true },
  );
}

/** Everything the settings screens show. Read-only: looking never changes state. */
export async function learningFor(
  businessId: string,
  now = new Date(),
): Promise<{ frequency: BriefingFrequency; detail: BriefingDetail; learning: AgentLearning }> {
  const [profile, signals] = await Promise.all([
    AgentProfile.findOne({ businessId }).lean<ProfileShape>(),
    signalsFor(businessId, new Date(now.getTime() - LEARNING.STATS_DAYS * 24 * HOUR_MS)),
  ]);
  const current = effective(profile);
  const changes = profile?.changes ?? [];
  const last = changes.at(-1);

  const lastLearned = (field: 'frequency' | 'detail') =>
    [...changes].reverse().find((row) => row.field === field && row.by === 'learning');

  const notices: string[] = [];
  if (current.frequency === BRIEFING_FREQUENCY.AUTO && current.cadence === BRIEFING_FREQUENCY.NOTABLE) {
    notices.push(
      lastLearned('frequency')?.reason ??
        'Morning summaries come only on days with something to act on, because most recent ones went unopened.',
    );
  }
  if (current.detailSetting === BRIEFING_DETAIL.AUTO && current.detail === BRIEFING_DETAIL.SHORT) {
    notices.push(
      lastLearned('detail')?.reason ??
        'Summaries are shorter because the full text was rarely opened. "Show more" still has everything.',
    );
  }

  return {
    frequency: current.frequency,
    detail: current.detailSetting,
    learning: {
      cadence: current.cadence,
      detail: current.detail,
      engagement: engagementStats(signals, now),
      lastChange: last
        ? ({
            at: last.at.toISOString(),
            field: last.field,
            from: last.from,
            to: last.to,
            reason: last.reason,
            by: last.by,
          } as BriefingAdaptationChange)
        : null,
      notice: notices.length ? notices.join(' ') : null,
    },
  };
}

