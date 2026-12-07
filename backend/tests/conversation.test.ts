import { CapacityOccupancy } from '../src/models/CapacityOccupancy.js';
import mongoose from 'mongoose';
import { DateTime } from 'luxon';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as gemini from '../src/lib/gemini.js';
import type { InboundMessage, MessagingProvider, SendResult } from '@scalivo/shared';
import { BOOKING_STATUS, SESSION_STATUS } from '@scalivo/shared';
import { Booking } from '../src/models/Booking.js';
import { Notification } from '../src/models/Notification.js';
import { FlowRun } from '../src/models/FlowRun.js';
import { Business } from '../src/models/Business.js';
import { Client } from '../src/models/Client.js';
import { ClientProfile } from '../src/models/ClientProfile.js';
import { AppointmentHolder } from '../src/models/AppointmentHolder.js';
import { Service } from '../src/models/Service.js';
import { SlotOccupancy } from '../src/models/SlotOccupancy.js';
import { Staff } from '../src/models/Staff.js';
import { BlockedTime } from '../src/models/BlockedTime.js';
import { handleInboundMessage } from '../src/whatsapp/router.js';
import { readConversation, writePendingPrompt } from '../src/whatsapp/state.js';
import { CONVERSATION_STATE } from '../src/whatsapp/fsm/states.js';
import { infraReady } from './infra.js';

/**
 * The conversation, end to end: a webhook payload goes in, replies come out,
 * and a booking exists at the end of it.
 *
 * Driven through handleInboundMessage rather than the machine directly, because
 * the ORDER of the interceptor chain is most of what Phase 1.4 gets right or
 * wrong. Testing `advance()` in isolation would pass happily while STOP was
 * being routed into the menu handler.
 *
 * Needs Mongo (replica set) and Redis: `docker compose up -d mongo redis`.
 */

const TZ = 'Asia/Karachi';
afterEach(() => vi.restoreAllMocks());
const SESSION_ID = 'test-session-fsm';
const LID = '1774039625903@lid';

/** Captures what the bot said, and never touches a network. */
class FakeProvider implements MessagingProvider {
  readonly name = 'fake';
  sent: string[] = [];

  async sendText(_sessionId: string, _to: string, text: string): Promise<SendResult> {
    this.sent.push(text);
    return { providerMessageId: `m${this.sent.length}`, acceptedAt: new Date() };
  }
  async getSessionStatus() {
    return SESSION_STATUS.READY;
  }
  async startSession() {
    return { status: SESSION_STATUS.READY };
  }
  async getSessionQr() {
    return null;
  }
  async provisionSession() {
    return { sessionId: 'fake-session', status: SESSION_STATUS.READY };
  }
  async registerWebhook() {
    /* the conversation path never provisions */
  }
  async getSessionPhone() {
    return '923001234567';
  }
  async resolveContactPhone() {
    return '923001234567';
  }
  parseWebhook() {
    return [];
  }
  /** What the bot said in reply to the last message only. */
  lastReplies(): string {
    return this.sent.join('\n');
  }
  clear() {
    this.sent = [];
  }
}

function inbound(body: string, overrides: Partial<InboundMessage> = {}): InboundMessage {
  return {
    providerMessageId: `in-${Math.random()}`,
    sessionId: SESSION_ID,
    contactPhone: '923001234567',
    contactLid: LID,
    body,
    type: 'text',
    receivedAt: new Date(),
    fromMe: false,
    isGroup: false,
    displayName: 'Sana Khan',
    hasMedia: false,
    ...overrides,
  };
}

const infraUp = await infraReady({ replicaSet: true, redis: true });

describe.skipIf(!infraUp)('conversation FSM', () => {
  let redis: Redis;
  let provider: FakeProvider;
  let businessId: string;
  let clientId: string;
  let hydrafacial: string;

  /** One customer message through the whole chain; returns what the bot said. */
  async function say(text: string, overrides: Partial<InboundMessage> = {}): Promise<string> {
    provider.clear();
    await handleInboundMessage({ redis, provider }, inbound(text, overrides));
    return provider.lastReplies();
  }

  const conversation = () => readConversation(redis, businessId, clientId);

  beforeAll(async () => {
    // Its OWN Redis database. This suite and the concurrency suite both call
    // flushdb() in beforeEach, and vitest runs files in parallel — sharing db 0
    // means each one periodically wipes the other's conversations mid-test.
    redis = new Redis(process.env.REDIS_URL!, { db: 2 });
    provider = new FakeProvider();
    await SlotOccupancy.syncIndexes();
  });

  afterAll(async () => {
    await Promise.all([mongoose.disconnect(), redis.quit()]);
  });

  beforeEach(async () => {
    const business = await Business.findOneAndUpdate(
      { slug: 'fsm-test' },
      {
        slug: 'fsm-test',
        name: 'FSM Test Salon',
        category: 'salon',
        timezone: TZ,
        slotIncrementMinutes: 15,
        minNoticeMinutes: 60,
        bookingHorizonDays: 30,
        whatsapp: { sessionId: SESSION_ID },
        // Reset every test: one test below moves the business to Growth.
        plan: null,
        trialEndsAt: null,
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
    businessId = String(business._id);

    await Promise.all([
      SlotOccupancy.deleteMany({ businessId }),
      CapacityOccupancy.deleteMany({ businessId }),
      Booking.deleteMany({ businessId }),
      // Bookings now confirm, and a confirmation leaves a row behind.
      Notification.deleteMany({ businessId }),
      // Every conversation this suite drives is now also recorded for the booking
      // funnel (milestone 3.9). Left behind, they accumulate across runs — and an
      // abandoned flow from the previous run reads as this run's abandonment.
      FlowRun.deleteMany({ businessId }),
      Service.deleteMany({ businessId }),
      Staff.deleteMany({ businessId }),
      BlockedTime.deleteMany({ businessId }),
      AppointmentHolder.deleteMany({ businessId }),
      Client.deleteMany({ lids: LID }),
      redis.flushdb(),
    ]);

    const [a] = await Service.insertMany([
      {
        businessId,
        name: 'Hydrafacial',
        durationMinutes: 45,
        priceMinor: 800_000,
        displayOrder: 1,
      },
      { businessId, name: 'Laser', durationMinutes: 20, priceMinor: 500_000, displayOrder: 2 },
    ]);
    hydrafacial = String(a!._id);

    // Open every day so the date menu always has options regardless of when the
    // suite runs — a test that only passes on weekdays is a flaky test.
    const hours = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
      dayOfWeek,
      opensAt: '09:00',
      closesAt: '18:00',
      breaks: [],
    }));

    const serviceIds = (await Service.find({ businessId })).map((s) => String(s._id));
    await Staff.insertMany([
      { businessId, name: 'Ayesha', serviceIds, workingHours: hours },
      { businessId, name: 'Sana', serviceIds, workingHours: hours },
    ]);

    const client = await Client.create({
      phone: '923001234567',
      lids: [LID],
      displayName: 'Sana Khan',
    });
    clientId = String(client._id);
    provider.clear();
  });

  /** Walks the menus to CONFIRMING: service 1, staff "no preference", day 1, slot 1. */
  async function walkToConfirming() {
    await say('hi');
    await say('1'); // Hydrafacial
    await say('3'); // No preference (2 staff + 1)
    await say('1'); // first available day
    return say('1'); // first slot
  }

  it('on Growth, answers a multi-treatment request plainly and starts nothing', async () => {
    await Business.updateOne({ _id: businessId }, { $set: { plan: 'growth', trialEndsAt: null } });
    vi.spyOn(gemini, 'generate').mockResolvedValue(
      JSON.stringify({ action: 'booking', service: 'Hydrafacial', staff: null, day: null, window: null, at: null }),
    );
    const reply = await say('Book Hydrafacial and Laser');
    expect(reply).toContain('one treatment per appointment');
    // The customer is never told about the owner's plan.
    expect(reply.toLowerCase()).not.toMatch(/plan|upgrade|pro\b|growth/);
    expect((await conversation())?.additionalServices).toBeUndefined();
    expect(await Booking.countDocuments({ businessId })).toBe(0);

    // A single treatment still books normally on Growth.
    const single = await say('hi');
    expect(single).toContain('Hydrafacial');
  });

  it('on a Growth trial, multi-treatment visits still work', async () => {
    await Business.updateOne(
      { _id: businessId },
      { $set: { plan: 'growth', trialEndsAt: new Date(Date.now() + 86_400_000) } },
    );
    vi.spyOn(gemini, 'generate').mockResolvedValue(
      JSON.stringify({ action: 'booking', service: 'Hydrafacial', staff: null, day: null, window: null, at: null }),
    );
    const opening = await say('Book Hydrafacial and Laser');
    expect(opening).toContain('first treatment');
    expect((await conversation())?.additionalServices).toHaveLength(1);
  });

  it('collects professionals for consecutive treatments, previews both times and commits only after consent', async () => {
    vi.spyOn(gemini, 'generate').mockResolvedValue(
      JSON.stringify({
        action: 'booking',
        service: 'Hydrafacial',
        staff: null,
        day: null,
        window: null,
        at: null,
      }),
    );
    const opening = await say('Book Hydrafacial and Laser');
    expect(opening).toContain('first treatment');
    expect((await conversation())?.additionalServices).toHaveLength(1);
    expect(await Booking.countDocuments({ businessId })).toBe(0);
    await say('1');
    expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_SEQUENCE_STAFF);
    await say('2');
    expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_DATE);
    expect((await conversation())?.staffId).toBeDefined();
    expect((await conversation())?.additionalServices?.[0]?.staffId).toBeDefined();
    await say('1');
    expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_SLOT);
    const preview = await say('1');
    expect(preview).toContain('Hydrafacial with Ayesha');
    expect(preview).toContain('Laser with Sana');
    expect(await Booking.countDocuments({ businessId })).toBe(0);
    const done = await say('yes');
    expect(done).toContain("You're booked");
    const saved = await Booking.find({ businessId }).sort({ startsAt: 1 });
    expect(saved).toHaveLength(2);
    expect(saved.every((booking) => booking.status === BOOKING_STATUS.CONFIRMED)).toBe(true);
    expect(saved[1]!.startsAt.getTime() - saved[0]!.startsAt.getTime()).toBe(45 * 60000);
  });

  it.each([false, true])(
    'keeps a selected appointment recipient through confirmation and can switch back to myself (self booking: %s)',
    async (forMyself) => {
      await say('hi');
      expect(await say('APPOINTMENT FOR Sam')).toContain('Booking for Sam');
      const selected = await AppointmentHolder.findOne({ businessId, clientId, name: 'Sam' });
      expect(selected).not.toBeNull();
      await say('1');
      await say('3');
      await say('1');
      await say('1');
      expect((await conversation())?.appointmentHolderId).toBe(String(selected!._id));
      expect(await say('APPOINTMENT FOR MYSELF')).toContain('appointment will be for MYSELF');
      expect((await conversation())?.appointmentHolderId).toBeUndefined();
      if (!forMyself) await say('APPOINTMENT FOR Sam');
      expect(await Booking.countDocuments({ businessId })).toBe(0);
      await say('yes');
      const saved = await Booking.findOne({ businessId });
      expect(saved).toMatchObject({
        appointmentHolderId: forMyself ? clientId : String(selected!._id),
        appointmentHolderName: forMyself ? 'Sana Khan' : 'Sam',
        status: BOOKING_STATUS.CONFIRMED,
      });
      expect(await AppointmentHolder.countDocuments({ businessId, clientId })).toBe(1);
    },
  );
  it.each([null, '12345'])(
    'requires a usable appointment name before committing when the stored name is %s',
    async (displayName) => {
      await walkToConfirming();
      await Client.updateOne({ _id: clientId }, { displayName });
      expect(await say('yes', { displayName: '12345' })).toContain('What name should I put');
      expect((await conversation())?.state).toBe(CONVERSATION_STATE.AWAITING_NAME);
      expect(await Booking.countDocuments({ businessId })).toBe(0);
      expect(await say('12345', { displayName: '12345' })).toContain('Please send a name');
      expect(await Booking.countDocuments({ businessId })).toBe(0);
      expect(await say('Sana Khan', { displayName: '12345' })).toContain("You're booked");
      expect((await Client.findById(clientId))!.displayName).toBe('Sana Khan');
      expect(await Booking.countDocuments({ businessId, status: BOOKING_STATUS.CONFIRMED })).toBe(
        1,
      );
    },
  );
  it('books end to end from a cold "hi"', async () => {
    const opening = await say('hi');
    expect(opening).toContain('Hydrafacial');
    expect(opening).toContain('45 min');
    expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_SERVICE);

    const staffPrompt = await say('1');
    expect(staffPrompt).toContain('Ayesha');
    expect(staffPrompt).toContain('No preference');

    const datePrompt = await say('3');
    expect(datePrompt).toContain('Which day');

    const slotPrompt = await say('1');
    expect(slotPrompt).toContain('Available times');

    const confirm = await say('1');
    expect(confirm).toContain('Please confirm');
    expect(confirm).toContain('Hydrafacial');
    expect((await conversation())?.state).toBe(CONVERSATION_STATE.CONFIRMING);

    const done = await say('yes');
    expect(done).toContain("You're booked");

    const booking = await Booking.findOne({ businessId, clientId });
    expect(booking).not.toBeNull();
    expect(booking!.serviceId).toBe(hydrafacial);
    expect(booking!.source).toBe('whatsapp');

    // Three occupancy rows for a 45-min service on a 15-min grid.
    expect(await SlotOccupancy.countDocuments({ bookingId: String(booking!._id) })).toBe(3);

    // CONFIRMED is terminal — the next message starts fresh, it does not resume.
    expect(await conversation()).toBeNull();
  });

  it('greets a returning customer by name', async () => {
    expect(await say('hi')).toContain('Sana');
  });

  it('welcomes the common ways of opening a chat', async () => {
    for (const opening of ['hello', 'Assalam o Alaikum', 'AOA', 'I want to book']) {
      await redis.flushdb();
      expect(await say(opening), opening).toContain('Welcome');
    }
  });

  // A "Welcome back" in answer to gibberish reads as the bot not listening. The
  // menu still follows, so a real customer who typo'd their opener is not stuck.
  it('apologises for an unrecognised opener, then shows the menu anyway', async () => {
    const reply = await say('Dhhdjd');
    expect(reply).toContain("didn't understand");
    expect(reply).not.toContain('Welcome');
    expect(reply).toContain('Hydrafacial');
    expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_SERVICE);
  });

  it('offers other times at confirmation without committing a booking', async () => {
    await walkToConfirming();
    const previous = await conversation();
    const reply = await say('What other slots are available');
    expect(reply).toContain('Available times:');
    expect(reply).not.toContain("didn't catch");
    expect(await conversation()).toMatchObject({
      state: CONVERSATION_STATE.SELECTING_SLOT,
      serviceId: previous?.serviceId,
      date: previous?.date,
      invalidCount: 0,
    });
    expect(await Booking.countDocuments({ businessId })).toBe(0);
  });

  it('keeps ambiguous confirmation replies unbooked without asking for menu numbers', async () => {
    await walkToConfirming();
    const reply = await say('maybe');
    expect(reply).toContain('Reply YES to confirm or NO');
    expect(reply).not.toContain('numbers above');
    expect((await conversation())?.state).toBe(CONVERSATION_STATE.CONFIRMING);
    expect(await Booking.countDocuments({ businessId })).toBe(0);
  });

  it('handles a natural cancellation request and waits for explicit approval', async () => {
    await walkToConfirming();
    await say('yes please');
    expect(await Booking.countDocuments({ businessId, status: BOOKING_STATUS.CONFIRMED })).toBe(1);
    vi.spyOn(gemini, 'generate').mockResolvedValue(JSON.stringify({ action: 'cancel' }));
    const reply = await say('I need to cancel my appointment');
    expect(reply).toContain('Reply YES to cancel');
    expect((await conversation())?.state).toBe(CONVERSATION_STATE.CANCELLING);
    expect(await Booking.countDocuments({ businessId, status: BOOKING_STATUS.CONFIRMED })).toBe(1);
    await say('yes please');
    expect(await Booking.countDocuments({ businessId, status: BOOKING_STATUS.CANCELLED })).toBe(1);
  });

  it('handles a natural rescheduling request and an ordinal appointment selection', async () => {
    await walkToConfirming();
    await say('YES');
    vi.spyOn(gemini, 'generate').mockResolvedValue(JSON.stringify({ action: 'reschedule' }));
    await say('can I move my appointment?');
    expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_BOOKING);
    await say('the first one');
    expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_DATE);
    expect(await Booking.countDocuments({ businessId, status: BOOKING_STATUS.CONFIRMED })).toBe(1);
  });

  it('uses the existing owner handoff for a natural policy question', async () => {
    vi.spyOn(gemini, 'generate').mockResolvedValue(JSON.stringify({ action: 'help' }));
    const reply = await say('what is the refund policy?');
    expect(reply).toContain('someone');
    expect((await conversation())?.state).toBe(CONVERSATION_STATE.HELP);
    expect(await Booking.countDocuments({ businessId })).toBe(0);
  });

  describe('global commands beat the FSM', () => {
    it('honours STOP mid-booking and discards the conversation', async () => {
      await walkToConfirming();
      expect((await conversation())?.state).toBe(CONVERSATION_STATE.CONFIRMING);

      const reply = await say('STOP');
      expect(reply).toContain("won't receive any more offers");

      // Not advanced — discarded. Answering "reply YES or NO" to an opt-out is
      // the exact bug the interceptor ordering exists to prevent.
      expect(await conversation()).toBeNull();
      expect((await ClientProfile.findOne({ businessId, clientId }))?.marketingOptOut).toBe(true);
      expect(await Booking.countDocuments({ businessId })).toBe(0);
    });

    /**
     * The opt-out belongs to the BUSINESS they messaged, not to the person.
     *
     * A Client row is global across the platform — one human, every business
     * they have ever dealt with. Telling one salon to stop must not silence
     * their gym, their clinic, and every business they have never heard of.
     */
    it('scopes the opt-out to the business they messaged', async () => {
      await say('STOP');

      const otherBusiness = String(new mongoose.Types.ObjectId());
      expect(
        await ClientProfile.exists({ businessId: otherBusiness, clientId, marketingOptOut: true }),
      ).toBeNull();
    });

    it('does not treat a sentence containing "stop" as an opt-out', async () => {
      await say("please don't stop sending me offers");
      expect(
        (await ClientProfile.findOne({ businessId, clientId }))?.marketingOptOut ?? false,
      ).toBe(false);
    });

    it('re-subscribes on START', async () => {
      await say('STOP');
      expect(await say('START')).toContain('back on the list');
      expect((await Client.findById(clientId))?.marketingOptOut).toBe(false);
    });

    it('routes HELP to a human from any state', async () => {
      await walkToConfirming();
      expect(await say('help')).toContain('get back to you');
      expect((await conversation())?.state).toBe(CONVERSATION_STATE.HELP);
    });

    it('cancels an existing booking and frees the grid', async () => {
      await walkToConfirming();
      await say('yes');
      const booking = await Booking.findOne({ businessId, clientId });

      const prompt = await say('CANCEL');
      expect(prompt).toContain('Cancel Hydrafacial');
      expect((await conversation())?.state).toBe(CONVERSATION_STATE.CANCELLING);

      expect(await say('yes')).toContain('cancelled');
      expect((await Booking.findById(booking!._id))?.status).toBe(BOOKING_STATUS.CANCELLED);
      expect(await SlotOccupancy.countDocuments({ bookingId: String(booking!._id) })).toBe(0);
    });

    it('offers to rebook the same service and staff after a cancel', async () => {
      await walkToConfirming();
      await say('yes');
      const booking = await Booking.findOne({ businessId, clientId });
      const staff = await Staff.findById(booking!.staffId);

      await say('CANCEL');
      const reply = await say('yes');
      expect(reply).toContain('cancelled');
      expect(reply).toContain('another day');
      expect(reply).toContain(`Hydrafacial with ${staff!.name}`);
      expect((await conversation())?.state).toBe(CONVERSATION_STATE.OFFERING_REBOOK);

      expect(await say('1')).toContain('Which day');
      const next = await conversation();
      expect(next?.state).toBe(CONVERSATION_STATE.SELECTING_DATE);
      expect(next?.serviceId).toBe(hydrafacial);
      expect(next?.staffId).toBe(booking!.staffId);
      // A fresh booking, not a reschedule: carrying the cancelled booking's id
      // would have commit() try to cancel it a second time.
      expect(next?.bookingId).toBeUndefined();
    });

    it('ends the conversation when the rebook offer is declined', async () => {
      await walkToConfirming();
      await say('yes');
      await say('CANCEL');
      await say('yes');

      expect(await say('no')).toContain('No problem');
      expect(await conversation()).toBeNull();
    });

    it('keeps the booking when a cancel is declined', async () => {
      await walkToConfirming();
      await say('yes');

      await say('CANCEL');
      expect(await say('no')).toContain('unchanged');
      expect(await Booking.countDocuments({ businessId, status: BOOKING_STATUS.CANCELLED })).toBe(
        0,
      );
    });

    it('says so plainly when there is nothing to cancel', async () => {
      expect(await say('CANCEL')).toContain("don't have any upcoming");
    });
  });

  describe('invalid input', () => {
    it('re-prompts, then hands over to a human on the third try', async () => {
      await say('hi');

      expect(await say('banana')).toContain("didn't catch that");
      expect((await conversation())?.invalidCount).toBe(1);

      expect(await say('99')).toContain("didn't catch that");
      expect((await conversation())?.invalidCount).toBe(2);

      expect(await say('???')).toContain('not following');
      expect((await conversation())?.state).toBe(CONVERSATION_STATE.HELP);
    });

    it('resets the counter on a valid reply', async () => {
      await say('hi');
      await say('banana');
      expect((await conversation())?.invalidCount).toBe(1);

      await say('1');
      expect((await conversation())?.invalidCount).toBe(0);
    });

    it('treats a voice note as invalid input, not an error', async () => {
      await say('hi');
      const reply = await say('', { type: 'audio', hasMedia: true, body: '' });
      expect(reply).toContain("didn't catch that");
    });
  });

  describe('the ambiguity the pending-prompt interceptor exists for', () => {
    it('reads a bare "4" as a rating when one is outstanding, not a menu pick', async () => {
      await walkToConfirming();
      await say('yes');
      const booking = await Booking.findOne({ businessId, clientId });

      await writePendingPrompt(
        redis,
        businessId,
        clientId,
        { kind: 'rating', bookingId: String(booking!._id) },
        600,
      );

      // Without the interceptor this "4" would start a booking for service #4.
      expect(await say('4')).toContain('Thanks for the feedback');
      expect(await Booking.countDocuments({ businessId })).toBe(1);
    });

    it('stops asking once the rating is answered', async () => {
      await walkToConfirming();
      await say('yes');
      const booking = await Booking.findOne({ businessId, clientId });
      await writePendingPrompt(
        redis,
        businessId,
        clientId,
        { kind: 'rating', bookingId: String(booking!._id) },
        600,
      );

      await say('5');
      expect(await say('hi')).toContain('Hydrafacial'); // a normal new booking
    });
  });

  describe('reply-to-act reminders', () => {
    /** A booked appointment with a reminder prompt armed, as reminders.ts does. */
    async function bookedWithReminder() {
      await walkToConfirming();
      await say('yes');
      const booking = await Booking.findOne({ businessId, clientId });
      await writePendingPrompt(
        redis,
        businessId,
        clientId,
        { kind: 'reminder', bookingId: String(booking!._id) },
        600,
      );
      return booking!;
    }

    it('records attendance on "1" without touching the business status', async () => {
      const booking = await bookedWithReminder();
      const before = booking.status;

      expect(await say('1')).toContain("you're confirmed");
      const after = await Booking.findById(booking._id);
      expect(after!.clientConfirmedAt).toBeInstanceOf(Date);
      expect(after!.status).toBe(before);
      // "1" must not have started a booking for service #1.
      expect(await Booking.countDocuments({ businessId })).toBe(1);
    });

    it('goes straight to the date menu on "2", keeping the service', async () => {
      await bookedWithReminder();
      await say('2');
      const state = await conversation();
      expect(state?.state).toBe(CONVERSATION_STATE.SELECTING_DATE);
      expect(state?.serviceId).toBe(hydrafacial);
    });

    it('asks for explicit approval on "3" and cancels only after YES', async () => {
      const booking = await bookedWithReminder();
      expect(await say('3')).toContain('Cancel Hydrafacial');
      expect((await Booking.findById(booking._id))!.status).not.toBe(BOOKING_STATUS.CANCELLED);
      await say('yes');
      expect((await Booking.findById(booking._id))!.status).toBe(BOOKING_STATUS.CANCELLED);
    });

    it('treats an unrelated message as a normal conversation, then releases "1"', async () => {
      await bookedWithReminder();
      expect(await say('hi')).toContain('Hydrafacial'); // the menu, not a re-prompt
      // Prompt consumed: "1" is now a menu pick (Hydrafacial → staff menu).
      await say('1');
      expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_STAFF);
    });

    it('lets a booking already in progress keep its "1", then confirms after', async () => {
      const booking = await bookedWithReminder();
      // The reminder lands while they are already booking something else.
      await redis.del(`prompt:${businessId}:${clientId}`);
      await say('hi'); // service menu on screen
      await writePendingPrompt(
        redis,
        businessId,
        clientId,
        { kind: 'reminder', bookingId: String(booking._id) },
        600,
      );

      await say('1'); // picks Hydrafacial from the menu, not the reminder
      expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_STAFF);
      expect((await Booking.findById(booking._id))!.clientConfirmedAt).toBeNull();

      await say('STOP'); // ends the flow
      await say('START');
      expect(await say('1')).toContain("you're confirmed");
      expect((await Booking.findById(booking._id))!.clientConfirmedAt).toBeInstanceOf(Date);
    });

    it('says so when the owner cancelled before the reply arrived', async () => {
      const booking = await bookedWithReminder();
      await Booking.updateOne({ _id: booking._id }, { status: BOOKING_STATUS.CANCELLED });
      expect(await say('1')).toContain('no longer upcoming');
      expect((await Booking.findById(booking._id))!.clientConfirmedAt).toBeNull();
    });
  });

  describe('races and edge cases', () => {
    it('re-offers instead of double booking when the slot goes at confirm', async () => {
      await walkToConfirming();
      const held = await conversation();

      // Someone else committed the slot while this customer was reading the
      // confirmation. Writing the occupancy rows directly is exactly what their
      // transaction would have done.
      await SlotOccupancy.create({
        businessId,
        staffId: held!.heldStaffId,
        slotStart: new Date(held!.slotStart!),
        bookingId: 'someone-elses-booking',
      });

      const reply = await say('yes');
      expect(reply).toContain('just went');
      expect(reply).toContain('Available times');

      // No booking for this customer, and the conversation is usable, not stuck.
      expect(await Booking.countDocuments({ businessId, clientId })).toBe(0);
      expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_SLOT);
    });

    /**
     * The TTLs disagree on purpose: holds last 5 minutes, conversations 30. A
     * customer who takes a phone call mid-booking lands here routinely.
     */
    it('still books when the hold expired but the slot is free', async () => {
      await walkToConfirming();
      const held = await conversation();
      expect(held!.holdToken).toBeTruthy();

      // The hold's TTL, fast-forwarded. Deleting only the hold keys leaves the
      // conversation intact — exactly the state the mismatch produces.
      const holdKeys = await redis.keys(`hold:${businessId}:*`);
      expect(holdKeys.length).toBeGreaterThan(0);
      await redis.del(...holdKeys);

      // The hold is advisory. Nothing else wants this slot, so the customer
      // must not be punished for reading slowly.
      expect(await say('yes')).toContain("You're booked");
      expect(await Booking.countDocuments({ businessId, clientId })).toBe(1);
    });

    it('re-offers when the hold expired AND someone else took the slot', async () => {
      await walkToConfirming();
      const held = await conversation();

      const holdKeys = await redis.keys(`hold:${businessId}:*`);
      await redis.del(...holdKeys);

      // Someone else's booking committed in the gap.
      await SlotOccupancy.create({
        businessId,
        staffId: held!.heldStaffId,
        slotStart: new Date(held!.slotStart!),
        bookingId: 'someone-elses-booking',
      });

      expect(await say('yes')).toContain('just went');
      expect(await Booking.countDocuments({ businessId, clientId })).toBe(0);
    });

    it('books an offered 5:30 PM for a 30-minute service, then rejects a duplicate and 5:30 AM', async () => {
      await Service.updateOne({ _id: hydrafacial }, { $set: { durationMinutes: 30 } });
      vi.spyOn(gemini, 'generate').mockResolvedValue(
        JSON.stringify({
          action: 'booking',
          service: 'Hydrafacial',
          staff: 'Ayesha',
          day: 'tomorrow',
          at: '17:30',
        }),
      );
      await say('hi');
      await say('1');
      await say('1');
      const dates = (await conversation())!.options!;
      const tomorrow = DateTime.now().setZone(TZ).plus({ days: 1 }).toISODate()!;
      const dateIndex = dates.indexOf(tomorrow) + 1;
      expect(dateIndex).toBeGreaterThan(0);
      expect(await say(String(dateIndex))).toContain('5:30 PM');
      expect(await say('Hydrafacial with Ayesha tomorrow at 5:30 PM')).toContain('Please confirm');
      expect(await say('yes')).toContain("You're booked");
      const booked = await Booking.findOne({ businessId, clientId });
      expect(DateTime.fromJSDate(booked!.startsAt, { zone: TZ }).toFormat('HH:mm')).toBe('17:30');
      expect(await say('Hydrafacial with Ayesha tomorrow at 5:30 PM')).toContain(
        'That exact time is not available',
      );
      expect(await say('yes')).not.toContain("You're booked");
      expect(await say('Hydrafacial with Ayesha tomorrow at 5:30 AM')).toContain(
        'That exact time is not available',
      );
      expect(await say('yes')).not.toContain("You're booked");
      expect(await Booking.countDocuments({ businessId, clientId })).toBe(1);
    });

    it('accepts the screenshot reply 3:00 PM without Gemini, then books only after YES', async () => {
      await say('hi');
      await say('1');
      await say('1');
      const dates = (await conversation())!.options!;
      const tomorrow = DateTime.now().setZone(TZ).plus({ days: 1 }).toISODate()!;
      expect(await say(String(dates.indexOf(tomorrow) + 1))).toContain('3:00 PM');
      const model = vi.spyOn(gemini, 'generate').mockResolvedValue(null);
      expect(await say('3:00 PM')).toContain('Please confirm');
      expect(model).not.toHaveBeenCalled();
      expect(await Booking.countDocuments({ businessId, clientId })).toBe(0);
      expect(await say('yes')).toContain("You're booked");
      const booking = await Booking.findOne({ businessId, clientId });
      expect(DateTime.fromJSDate(booking!.startsAt, { zone: TZ }).toFormat('HH:mm')).toBe('15:00');
    });

    it('cannot confirm an earlier time when the model misclassifies a new ambiguous time', async () => {
      await walkToConfirming();
      vi.spyOn(gemini, 'generate').mockResolvedValue(JSON.stringify({ action: 'off_topic' }));
      await say('book at 5:30 tomorrow');
      expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_SLOT);
      expect((await conversation())?.holdToken).toBeUndefined();
      expect(await say('yes')).not.toContain("You're booked");
      expect(await Booking.countDocuments({ businessId, clientId })).toBe(0);
    });

    it.each(['ambiguous', 'invalid', 'unavailable', 'model unavailable'] as const)(
      'does not book an earlier selection after a new %s time request',
      async (reason) => {
        await walkToConfirming();
        const original = await conversation();
        const message =
          reason === 'ambiguous'
            ? 'book at 5;30'
            : reason === 'invalid'
              ? 'book at 25:00'
              : reason === 'unavailable'
                ? 'book at 5;30 pm'
                : 'book at 3pm for my sister';
        vi.spyOn(gemini, 'generate').mockResolvedValue(
          reason === 'model unavailable'
            ? null
            : JSON.stringify({ action: 'booking', at: '15:00' }),
        );
        const reply = await say(message);
        expect(reply).toContain(
          reason === 'ambiguous'
            ? 'Neither the AM nor PM time is available'
            : reason === 'unavailable'
              ? 'That exact time is not available'
              : reason === 'model unavailable'
                ? 'I could not understand the full booking request'
                : 'Please give one exact time',
        );
        const fresh = await conversation();
        expect(fresh?.state).toBe(CONVERSATION_STATE.SELECTING_SLOT);
        expect(fresh?.holdToken).toBeUndefined();
        expect(fresh?.slotStart).toBeUndefined();
        expect(fresh?.holdToken).not.toBe(original?.holdToken);
        expect(await say('yes')).not.toContain("You're booked");
        expect(await Booking.countDocuments({ businessId, clientId })).toBe(0);
      },
    );

    it.each([
      'closing',
      'break',
      'blocked',
      'inactive staff',
      'inactive service',
      'notice',
      'horizon',
    ] as const)('rechecks %s changed after the confirmation prompt', async (change) => {
      await walkToConfirming();
      const held = (await conversation())!;
      const start = new Date(held.slotStart!);
      const local = DateTime.fromJSDate(start, { zone: TZ });
      if (change === 'closing' || change === 'break') {
        const hours = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
          dayOfWeek,
          opensAt: '09:00',
          closesAt: change === 'closing' ? '09:00' : '18:00',
          breaks:
            change === 'break'
              ? [
                  {
                    startsAt: local.toFormat('HH:mm'),
                    endsAt: local.plus({ minutes: 45 }).toFormat('HH:mm'),
                  },
                ]
              : [],
        }));
        await Staff.updateOne({ _id: held.heldStaffId }, { $set: { workingHours: hours } });
      } else if (change === 'blocked') {
        await BlockedTime.create({
          businessId,
          staffId: held.heldStaffId,
          startsAt: start,
          endsAt: new Date(start.getTime() + 45 * 60000),
          reason: 'Unavailable',
        });
      } else if (change === 'inactive staff') {
        await Staff.updateOne({ _id: held.heldStaffId }, { $set: { active: false } });
      } else if (change === 'inactive service') {
        await Service.updateOne({ _id: hydrafacial }, { $set: { active: false } });
      } else {
        await Business.updateOne(
          { _id: businessId },
          {
            $set:
              change === 'notice' ? { minNoticeMinutes: 60 * 24 * 31 } : { bookingHorizonDays: 0 },
          },
        );
      }
      expect(await say('yes')).not.toContain("You're booked");
      expect(await Booking.countDocuments({ businessId, clientId })).toBe(0);
      expect(await SlotOccupancy.countDocuments({ businessId })).toBe(0);
    });

    it('serialises two messages sent faster than processing', async () => {
      await say('hi');
      provider.clear();

      // Both pick service 1. Without the lock both would read SELECTING_SERVICE
      // and both would advance it.
      const results = await Promise.allSettled([
        handleInboundMessage({ redis, provider }, inbound('1')),
        handleInboundMessage({ redis, provider }, inbound('1')),
      ]);

      // Exactly one advances; the loser signals a retry to the durable worker.
      expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
      const state = (await conversation())?.state;
      expect([CONVERSATION_STATE.SELECTING_STAFF, CONVERSATION_STATE.SELECTING_DATE]).toContain(
        state,
      );
    });

    it('starts clean after the conversation TTL expires', async () => {
      await say('hi');
      await say('1');
      await redis.del(`conv:${businessId}:${clientId}`); // the 30-min TTL

      // No stale half-booking — a fresh greeting, from the top.
      const reply = await say('1');
      expect(reply).toContain('Welcome');
      expect((await conversation())?.state).toBe(CONVERSATION_STATE.SELECTING_SERVICE);
    });

    it('ignores group chats and its own messages', async () => {
      await say('hi', { isGroup: true });
      expect(provider.sent).toHaveLength(0);

      await say('hi', { fromMe: true });
      expect(provider.sent).toHaveLength(0);
    });

    // Linking a device makes WhatsApp emit protocol events (key distribution,
    // sync) for existing contacts, and OpenWA surfaces them as message.received
    // with type 'unknown' and no body. Answering them sent the booking menu to
    // people who had never written to the business.
    it('ignores an empty non-media event, and creates no client for it', async () => {
      const ghostLid = '99999999999999@lid';
      await Client.deleteMany({ lids: ghostLid });
      await say('', {
        type: 'unknown',
        body: '',
        contactLid: ghostLid,
        contactPhone: '923330000000',
      });
      expect(provider.sent).toHaveLength(0);
      expect(await Client.findOne({ lids: ghostLid })).toBeNull();
    });

    it('ignores a message for a session no business owns', async () => {
      await say('hi', { sessionId: 'not-a-real-session' });
      expect(provider.sent).toHaveLength(0);
    });

    it('records lastInboundAt for session health', async () => {
      await say('hi');
      const business = await Business.findById(businessId);
      expect(business?.whatsapp?.lastInboundAt).toBeInstanceOf(Date);
    });
  });
});
