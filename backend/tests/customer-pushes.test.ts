import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InboundMessage, MessagingProvider, SendResult } from '@scalivo/shared';
import { BOOKING_STATUS, CAMPAIGN_STATUS, FOLLOW_UP_STATUS, SESSION_INTENT, SESSION_STATUS } from '@scalivo/shared';
import * as gemini from '../src/lib/gemini.js';
import {
  campaignFinishedPush,
  customerAlertPush,
  followUpLapsedPush,
  goodReviewPush,
  missedMessagesPush,
  numberChangedPush,
  sessionDownPush,
  sessionRestoredPush,
} from '../src/push/customer-events.js';
import { Booking } from '../src/models/Booking.js';
import { Business } from '../src/models/Business.js';
import { Campaign } from '../src/models/Campaign.js';
import { Client } from '../src/models/Client.js';
import { ClientProfile } from '../src/models/ClientProfile.js';
import { Review } from '../src/models/Review.js';
import { Service } from '../src/models/Service.js';
import { recordRating } from '../src/reviews/record.js';
import { drainCampaign } from '../src/retention/campaigns.js';
import { raiseSessionAlarm } from '../src/session-health/alert.js';
import { countMissedMessage, flushMissedMessages } from '../src/session-health/missed.js';
import { handleSessionStatus } from '../src/session-health/monitor.js';
import { followUpsOnce } from '../src/followups/job.js';
import { handleInboundMessage } from '../src/whatsapp/router.js';
import { writeConversation } from '../src/whatsapp/state.js';
import { CONVERSATION_STATE } from '../src/whatsapp/fsm/states.js';
import { infraReady } from './infra.js';

type Pushed = { businessId: string; title: string; body: string; kind?: string; route?: string; collapseKey?: string; channel: string };
const pushes: Pushed[] = [];
vi.mock('../src/push/fcm.js', async (orig) => ({
  ...(await orig<typeof import('../src/push/fcm.js')>()),
  pushToOwners: vi.fn(async (businessId: string, m: Omit<Pushed, 'businessId'>) => {
    pushes.push({ businessId, ...m });
    return 1;
  }),
}));

const DAY = 24 * 60 * 60 * 1000;

describe('customer push wording', () => {
  it('names the customer and opens their profile, one notification per customer', () => {
    const help = customerAlertPush('help', { businessName: 'Glow', clientId: 'c1', clientName: 'Zara Ali' });
    expect(help).toMatchObject({ route: '/client', clientId: 'c1', kind: 'customer.help', collapseKey: 'customer:c1' });
    expect(help.body).toBe('Zara Ali asked to speak to someone.');
    expect(customerAlertPush('stuck', { businessName: 'Glow', clientId: 'c1', clientName: null }).title).toBe(
      'A customer is stuck with the booking bot',
    );
    expect(customerAlertPush('waiting', { businessName: 'Glow', clientId: 'c1', clientName: 'Zara' }).kind).toBe('customer.waiting');
  });

  it('shows the stars on a good review', () => {
    const push = goodReviewPush({ rating: 5, authorName: 'Zara', serviceName: 'Facial', bookingId: 'b', clientId: 'c' });
    expect(push.title).toBe('New ★★★★★ review from Zara');
    expect(push.route).toBe('/reviews');
  });

  it('tells action_required apart from a dropped session, and collapses both', () => {
    const dropped = sessionDownPush({ businessName: 'Glow', status: 'disconnected', queuedMessages: 2 });
    const phone = sessionDownPush({ businessName: 'Glow', status: 'action_required', queuedMessages: 0 });
    expect(dropped.title).toBe('WhatsApp disconnected');
    expect(dropped.body).toContain('2 messages waiting');
    expect(phone.title).toBe('WhatsApp needs attention');
    expect(phone.body).toContain('open WhatsApp on the business phone');
    expect([dropped.collapseKey, phone.collapseKey, sessionRestoredPush({ businessName: 'Glow' }).collapseKey]).toEqual([
      'session',
      'session',
      'session',
    ]);
    expect(sessionRestoredPush({ businessName: 'Glow' }).route).toBeUndefined();
  });

  it('counts missed messages and campaign recipients in plain words', () => {
    expect(missedMessagesPush({ businessName: 'Glow', count: 1 }).title).toBe('1 message not answered');
    expect(missedMessagesPush({ businessName: 'Glow', count: 3 }).body).toContain('3 messages reached Glow');
    expect(campaignFinishedPush({ campaignId: 'x', sent: 1 }).body).toContain('1 customer.');
    expect(campaignFinishedPush({ campaignId: 'x', sent: 0 }).body).toContain('no customers were eligible');
    expect(numberChangedPush({ businessName: 'Glow', from: '923001', to: '923002' }).body).toContain('+923002 (was +923001)');
  });

  it('gives the lapse reason on a follow-up', () => {
    const push = followUpLapsedPush({ who: 'Sana', serviceName: 'Facial', reason: 'no_reply', bookingId: 'b', clientId: 'c' });
    expect(push.body).toBe("Facial is due and isn't booked. They didn't reply.");
    expect(push.collapseKey).toBe('followup:b');
  });
});

const ready = await infraReady({ replicaSet: true, redis: true });

class FakeProvider implements MessagingProvider {
  readonly name = 'fake';
  phone: string | null = '923001112222';
  async sendText(): Promise<SendResult> {
    return { providerMessageId: `m${Math.random()}`, acceptedAt: new Date() };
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
    return { sessionId: 'x', status: SESSION_STATUS.READY };
  }
  async registerWebhook() {}
  async getSessionPhone() {
    return this.phone;
  }
  async resolveContactPhone() {
    return null;
  }
  parseWebhook() {
    return [];
  }
}

describe.skipIf(!ready)('customer pushes', () => {
  const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
  const sessionId = `push-test-${stamp}`;
  const phone = `92311${stamp.slice(-7)}`;
  let redis: Redis;
  let provider: FakeProvider;
  let businessId: string;
  let clientId: string;

  const inbound = (body: string, overrides: Partial<InboundMessage> = {}): InboundMessage => ({
    providerMessageId: `in-${Math.random()}`,
    sessionId,
    contactPhone: phone,
    contactLid: `${stamp}@lid`,
    body,
    type: 'text',
    receivedAt: new Date(),
    fromMe: false,
    isGroup: false,
    displayName: 'Zara Push',
    hasMedia: false,
    ...overrides,
  });
  const say = (text: string) => handleInboundMessage({ redis, provider }, inbound(text));
  const kinds = () => pushes.map((p) => p.kind);

  beforeAll(async () => {
    // Keys here are all scoped to this run's business, so nothing is flushed.
    redis = new Redis(process.env.REDIS_URL!, { db: 15 });
    provider = new FakeProvider();
    const business = await Business.create({
      slug: `push-test-${stamp}`,
      name: 'Push Test Salon',
      category: 'salon',
      timezone: 'Asia/Karachi',
      whatsapp: { sessionId, status: SESSION_STATUS.READY, intent: SESSION_INTENT.LIVE, phone: '923001112222' },
    });
    businessId = String(business._id);
  });

  afterEach(() => vi.restoreAllMocks());

  beforeEach(async () => {
    pushes.length = 0;
    // As with no GEMINI_API_KEY: free text is not interpreted.
    vi.spyOn(gemini, 'generate').mockResolvedValue(null);
  });

  afterAll(async () => {
    const ids = [businessId];
    await Promise.all([
      Business.deleteMany({ _id: { $in: ids } }),
      Booking.deleteMany({ businessId: { $in: ids } }),
      Review.deleteMany({ businessId: { $in: ids } }),
      Campaign.deleteMany({ businessId: { $in: ids } }),
      Service.deleteMany({ businessId: { $in: ids } }),
      ClientProfile.deleteMany({ businessId: { $in: ids } }),
      Client.deleteMany({ phone }),
    ]);
    await Promise.all([mongoose.disconnect(), redis.quit()]);
  });

  describe('customers who need a person', () => {
    it('pushes HELP once per half hour per customer', async () => {
      await say('HELP');
      await say('HELP');
      expect(kinds()).toEqual(['customer.help']);
      clientId = (await Client.findOne({ phone }).lean())!._id.toString();
      expect(pushes[0]).toMatchObject({ route: '/client', clientId, collapseKey: `customer:${clientId}` });
    });

    it('pushes when the bot gives up after three confused replies', async () => {
      await writeConversation(redis, businessId, clientId, {
        state: CONVERSATION_STATE.SELECTING_SERVICE,
        options: ['a', 'b'],
        invalidCount: 2,
      });
      await say('zzzz');
      expect(kinds()).toEqual(['customer.stuck']);
    });

    it('pushes when a handed-over customer writes again', async () => {
      await writeConversation(redis, businessId, clientId, { state: CONVERSATION_STATE.HELP, invalidCount: 0 });
      // Not a greeting: "hello" would start a fresh booking instead.
      await say('any update on my question');
      expect(kinds()).toEqual(['customer.waiting']);
    });

    it('counts history replayed after a re-link as one push', async () => {
      const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
      for (let i = 0; i < 3; i += 1) await handleInboundMessage({ redis, provider }, inbound(`old ${i}`, { receivedAt: old }));
      expect(pushes).toEqual([]);
      expect(await flushMissedMessages(redis, sessionId)).toBe(3);
      expect(await flushMissedMessages(redis, sessionId)).toBe(0);
      expect(pushes).toEqual([expect.objectContaining({ kind: 'session.missed_messages', businessId })]);
      expect(pushes[0]!.title).toBe('3 messages not answered');
      // The counter is per session and only the first message arms the timer.
      await countMissedMessage(redis, `${sessionId}-other`);
      expect(await flushMissedMessages(redis, `${sessionId}-other`)).toBe(1);
      expect(pushes).toHaveLength(1);
    });
  });

  describe('reviews', () => {
    const completedBooking = async () =>
      String(
        (
          await Booking.create({
            businessId,
            clientId,
            staffId: 's',
            serviceId: String(new mongoose.Types.ObjectId()),
            startsAt: new Date(Date.now() - DAY),
            durationMinutes: 30,
            status: BOOKING_STATUS.COMPLETED,
            priceMinor: 100,
            source: 'whatsapp',
          })
        )._id,
      );

    it('flags a low rating and celebrates a good one, each once', async () => {
      const low = await completedBooking();
      const good = await completedBooking();
      await recordRating({ businessId, clientId, bookingId: low, rating: 2 });
      await recordRating({ businessId, clientId, bookingId: good, rating: 5 });
      await recordRating({ businessId, clientId, bookingId: good, rating: 5 });
      await vi.waitFor(() => expect(pushes).toHaveLength(2));
      expect(pushes.map((p) => [p.kind, p.route])).toEqual([
        ['review.low', '/reviews'],
        ['review.good', '/reviews'],
      ]);
    });
  });

  describe('WhatsApp session', () => {
    const status = (s: (typeof SESSION_STATUS)[keyof typeof SESSION_STATUS]) =>
      handleSessionStatus({ redis, provider }, { sessionId, status: s, occurredAt: new Date() } as never);

    it('says it is back once per outage, and only after an alarm', async () => {
      await status(SESSION_STATUS.READY);
      expect(pushes).toEqual([]);

      await raiseSessionAlarm(redis, { businessId, businessName: 'Push Test Salon', status: SESSION_STATUS.DISCONNECTED, queuedMessages: 0 });
      await status(SESSION_STATUS.READY);
      await status(SESSION_STATUS.READY);
      expect(kinds()).toEqual(['session.down', 'session.restored']);
      expect(pushes[0]!.collapseKey).toBe('session');
    });

    it('notices the re-linked phone is a different number', async () => {
      provider.phone = '923009998888';
      await raiseSessionAlarm(redis, { businessId, businessName: 'Push Test Salon', status: SESSION_STATUS.QR_READY, queuedMessages: 0 });
      await status(SESSION_STATUS.READY);
      expect(kinds()).toEqual(['session.down', 'session.restored', 'session.number_changed']);
      expect((await Business.findById(businessId).lean())?.whatsapp?.phone).toBe('923009998888');
    });
  });

  describe('campaigns', () => {
    it('reports a finished campaign once', async () => {
      const campaign = await Campaign.create({ businessId, audience: 'lapsed', message: 'Hi', recipients: 0 });
      await drainCampaign({ redis, provider }, String(campaign._id));
      await drainCampaign({ redis, provider }, String(campaign._id));
      expect(pushes.filter((p) => p.kind === 'campaign.finished')).toHaveLength(1);
      expect((await Campaign.findById(campaign._id).lean())?.status).toBe(CAMPAIGN_STATUS.SENT);
    });

    it('says once that a campaign cannot send without WhatsApp', async () => {
      const unlinked = await Business.create({ slug: `push-test-nowa-${stamp}`, name: 'No WA', category: 'salon' });
      const campaign = await Campaign.create({ businessId: String(unlinked._id), audience: 'lapsed', message: 'Hi', recipients: 3 });
      await drainCampaign({ redis, provider }, String(campaign._id));
      await drainCampaign({ redis, provider }, String(campaign._id));
      expect(kinds()).toEqual(['campaign.stalled']);
      expect(pushes[0]!.route).toBe('/qr');
      await Promise.all([Business.deleteOne({ _id: unlinked._id }), Campaign.deleteOne({ _id: campaign._id })]);
    });
  });

  describe('follow-up lapses', () => {
    const lapsing = async () => {
      const serviceId = String(
        (await Service.create({ businessId, name: 'Retired', durationMinutes: 30, priceMinor: 1, active: false }))._id,
      );
      return Booking.create({
        businessId,
        clientId,
        staffId: 's',
        serviceId,
        startsAt: new Date(Date.now() - 40 * DAY),
        durationMinutes: 30,
        status: BOOKING_STATUS.COMPLETED,
        priceMinor: 100,
        source: 'whatsapp',
        followUp: {
          status: FOLLOW_UP_STATUS.NUDGED,
          dueAt: new Date(Date.now() - 20 * DAY),
          serviceId,
          setAt: new Date(Date.now() - 40 * DAY),
          nudgedAt: new Date(Date.now() - 20 * DAY),
        },
      });
    };
    // 23:00 and 12:00 in Karachi (UTC+5).
    const night = new Date('2026-12-08T18:00:00Z');
    const noon = new Date('2026-12-08T07:00:00Z');

    it('waits for waking hours, then lapses and pushes', async () => {
      const booking = await lapsing();
      await followUpsOnce({ redis, provider }, night);
      expect(pushes).toEqual([]);
      expect((await Booking.findById(booking._id).lean())?.followUp?.status).toBe(FOLLOW_UP_STATUS.NUDGED);

      await followUpsOnce({ redis, provider }, noon);
      expect((await Booking.findById(booking._id).lean())?.followUp?.status).toBe(FOLLOW_UP_STATUS.LAPSED);
      expect(pushes.filter((p) => p.businessId === businessId).map((p) => [p.kind, p.route])).toEqual([
        ['followup.lapsed', '/follow-ups'],
      ]);
    });
  });
});
