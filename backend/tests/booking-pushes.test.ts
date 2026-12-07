import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOOKING_STATUS, SESSION_STATUS, type MessagingProvider, type SendResult } from '@scalivo/shared';
import type { PushMessage } from '../src/push/fcm.js';

/**
 * What the owner is told about bookings they did not make themselves
 * (docs/NOTIFICATIONS_PLAN.md §4, Bookings): the copy, and that each push goes
 * once, only for customer and system actions, never for the owner's own.
 */

const pushes: (PushMessage & { businessId: string })[] = [];
vi.mock('../src/push/fcm.js', async (orig) => ({
  ...(await orig<typeof import('../src/push/fcm.js')>()),
  pushToOwners: vi.fn(async (businessId: string, message: PushMessage) => {
    pushes.push({ businessId, ...message });
    return 1;
  }),
}));

const events = await import('../src/push/booking-events.js');
const { infraReady, assertOk } = await import('./infra.js');

const TZ = 'Asia/Karachi';
const at = (iso: string) => new Date(iso);

describe('booking push copy', () => {
  const facts = {
    bookingId: 'b'.repeat(24),
    clientId: 'c'.repeat(24),
    who: 'Zara',
    serviceName: 'Facial',
    staffName: 'Ayesha',
    // Tue 9 Dec 2026, 4:00 pm in Karachi.
    startsAt: at('2026-12-09T11:00:00Z'),
    timezone: TZ,
  };

  it('opens the appointment, says what happened, and replaces earlier pushes about it', () => {
    const push = events.bookingCreated(facts);
    expect(push).toMatchObject({
      title: 'New booking: Zara',
      body: 'Facial with Ayesha, Wed 9 Dec, 4:00 pm',
      channel: 'scalivo.bookings',
      route: '/appointment',
      kind: 'booking.created',
      bookingId: facts.bookingId,
      clientId: facts.clientId,
      startsAt: facts.startsAt,
      collapseKey: `booking:${facts.bookingId}`,
    });
  });

  it('names the website, a multi-service visit, and a paid deposit', () => {
    expect(events.bookingCreated(facts, { source: 'web' }).body).toBe('Facial with Ayesha, Wed 9 Dec, 4:00 pm · via your website');
    expect(events.bookingCreated(facts, { services: 3 }).body).toBe('3 services from Wed 9 Dec, 4:00 pm');
    const paid = events.bookingCreated(facts, { depositPaid: true });
    expect(paid.title).toBe('Deposit paid: Zara is booked');
    expect(paid.kind).toBe('booking.deposit_paid');
  });

  it('asks for approval with the deadline', () => {
    // A deadline on another day carries its date; today's is just a time.
    const push = events.approvalRequested(facts, { expiresAt: at('2030-01-01T11:30:00Z') });
    expect(push.title).toBe("Approve Zara's booking?");
    expect(push.body).toBe('Facial, Wed 9 Dec, 4:00 pm. Accept or decline by Tue 1 Jan, 4:30 pm.');
    expect(push.kind).toBe('booking.approval_requested');
    const soon = new Date(Date.now() + 60_000);
    expect(events.approvalRequested(facts, { expiresAt: soon }).body).toMatch(/Accept or decline by \d{1,2}:\d{2} (am|pm)\.$/);
  });

  it('describes a move on the same day by its times, and across days in full', () => {
    expect(events.rescheduledByCustomer(facts, at('2026-12-09T09:00:00Z')).body).toBe(
      'Facial from 2:00 pm to 4:00 pm on Wed 9 Dec.',
    );
    expect(events.rescheduledByCustomer(facts, at('2026-12-08T09:00:00Z')).body).toBe(
      'Facial from Tue 8 Dec, 2:00 pm to Wed 9 Dec, 4:00 pm.',
    );
  });

  it('cancellations, expiries and lost confirmations', () => {
    expect(events.cancelledByCustomer(facts)).toMatchObject({ title: 'Zara cancelled', kind: 'booking.cancelled' });
    expect(events.approvalExpired(facts).kind).toBe('booking.approval_expired');
    expect(events.depositExpired(facts).title).toBe("Zara didn't pay the deposit");
    expect(events.confirmationUndelivered(facts).title).toBe("Booking confirmation didn't reach Zara");
    expect(events.unconfirmed(facts).kind).toBe('booking.unconfirmed');
    expect(events.reminderUndelivered(facts).kind).toBe('booking.undelivered');
  });

  it('deposit money problems go to Account and billing, in rupees', () => {
    const mismatch = events.depositMismatch(facts, { expectedMinor: 100_000, receivedMinor: 50_000 });
    expect(mismatch.channel).toBe('scalivo.account');
    expect(mismatch.body).toContain('paid Rs 500 for a Rs 1,000 deposit');
    expect(events.refundFailed(facts, 100_000).kind).toBe('deposit.refund_failed');
    expect(events.depositAutoRefunded(facts, 100_000).kind).toBe('deposit.auto_refunded');
  });

  it('names a customer by name, then phone, then "A customer"', () => {
    expect(events.customerLabel({ displayName: ' Zara ', phone: '923001234567' })).toBe('Zara');
    expect(events.customerLabel({ displayName: null, phone: '923001234567' })).toBe('+923001234567');
    expect(events.customerLabel(null)).toBe('A customer');
  });
});

const infraUp = await infraReady({ replicaSet: true, redis: true });

/** Records what the customer was told, and never touches a network. */
class FakeProvider implements MessagingProvider {
  readonly name = 'fake';
  sent: { to: string; text: string }[] = [];
  async sendText(_sessionId: string, to: string, text: string): Promise<SendResult> {
    this.sent.push({ to, text });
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
  async registerWebhook() {}
  async getSessionPhone() {
    return '923001234567';
  }
  async resolveContactPhone() {
    return null;
  }
  parseWebhook() {
    return [];
  }
}

describe.skipIf(!infraUp)('booking pushes', async () => {
  const { Booking } = await import('../src/models/Booking.js');
  const { Business } = await import('../src/models/Business.js');
  const { Client } = await import('../src/models/Client.js');
  const { ClientProfile } = await import('../src/models/ClientProfile.js');
  const { Notification } = await import('../src/models/Notification.js');
  const { Service } = await import('../src/models/Service.js');
  const { Staff } = await import('../src/models/Staff.js');
  const { SlotOccupancy } = await import('../src/models/SlotOccupancy.js');
  const { CapacityOccupancy } = await import('../src/models/CapacityOccupancy.js');
  const { createBooking, holdSlot } = await import('../src/bookings/create.js');
  const { setBookingOutcome } = await import('../src/bookings/outcome.js');
  const { expireApprovalRequests } = await import('../src/bookings/approval.js');
  const { confirmBooking, confirmBookings } = await import('../src/notifications/confirm.js');
  const { rescheduleBooking } = await import('../src/calendar/reschedule.js');
  const { wallClockToUtc } = await import('../src/lib/time.js');

  const stamp = Date.now();
  let redis: Redis;
  let provider: FakeProvider;
  let deps: { redis: Redis; provider: FakeProvider };
  let businessId: string;
  let serviceId: string;
  let staffId: string;
  let clientId: string;
  const clients: string[] = [];

  // A weekday a week out, so no notice period or horizon gets in the way.
  const day = (() => {
    const d = new Date(Date.now() + 7 * 86_400_000);
    return d.toISOString().slice(0, 10);
  })();
  const local = (hhmm: string) => wallClockToUtc(`${day}T${hhmm}`, TZ);
  const phone = () => `92399${String(stamp % 100_000).padStart(5, '0')}${String(clients.length).padStart(2, '0')}`;

  async function book(startsAt: Date, forClient = clientId) {
    const held = await holdSlot(redis, { businessId, serviceId, startsAt, staffId, source: 'web' });
    assertOk(held, 'the hold');
    const created = await createBooking(redis, {
      businessId,
      staffId: held.hold.staffId,
      clientId: forClient,
      serviceId,
      startsAt,
      source: 'web',
      holdToken: held.hold.token,
    });
    assertOk(created, 'the booking');
    return created.booking;
  }

  const kinds = () => pushes.map((p) => p.kind);

  beforeAll(async () => {
    redis = new Redis(process.env.REDIS_URL!, { db: 13 });
    const business = await Business.create({
      slug: `booking-pushes-${stamp}`,
      name: 'Push Test Salon',
      category: 'salon',
      timezone: TZ,
      slotIncrementMinutes: 15,
      minNoticeMinutes: 0,
      bookingHorizonDays: 30,
      'whatsapp.sessionId': `booking-pushes-${stamp}`,
    });
    businessId = String(business._id);
    serviceId = String((await Service.create({ businessId, name: 'Facial', durationMinutes: 30, priceMinor: 300_000 }))._id);
    const hours = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, opensAt: '09:00', closesAt: '20:00', breaks: [] }));
    staffId = String((await Staff.create({ businessId, name: 'Ayesha', serviceIds: [serviceId], workingHours: hours }))._id);
  });

  beforeEach(async () => {
    pushes.length = 0;
    provider = new FakeProvider();
    deps = { redis, provider };
    await Promise.all([
      Booking.deleteMany({ businessId }),
      SlotOccupancy.deleteMany({ businessId }),
      CapacityOccupancy.deleteMany({ businessId }),
      Notification.deleteMany({ businessId }),
      ClientProfile.deleteMany({ businessId }),
      redis.flushdb(),
    ]);
    const client = await Client.create({ phone: phone(), displayName: `Zara ${stamp}` });
    clientId = String(client._id);
    clients.push(clientId);
  });

  afterAll(async () => {
    await Promise.all([
      Booking.deleteMany({ businessId }),
      SlotOccupancy.deleteMany({ businessId }),
      CapacityOccupancy.deleteMany({ businessId }),
      Notification.deleteMany({ businessId }),
      ClientProfile.deleteMany({ businessId }),
      Service.deleteMany({ businessId }),
      Staff.deleteMany({ businessId }),
      Business.deleteOne({ _id: businessId }),
      Client.deleteMany({ _id: { $in: clients } }),
    ]);
    await Promise.all([mongoose.disconnect(), redis.quit()]);
  });

  it("tells the owner about a customer's booking once, with who, what and when", async () => {
    const booking = await book(local('16:00'));
    await confirmBooking(deps, businessId, booking.id, { notifyOwner: true });
    await confirmBooking(deps, businessId, booking.id, { notifyOwner: true });

    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({
      businessId,
      kind: 'booking.created',
      title: `New booking: Zara ${stamp}`,
      route: '/appointment',
      bookingId: booking.id,
      clientId,
    });
    expect(pushes[0]!.body).toMatch(/^Facial with Ayesha, .* 4:00 pm · via your website$/);
  });

  it('says nothing about a booking the owner made', async () => {
    const booking = await book(local('16:00'));
    await confirmBooking(deps, businessId, booking.id);
    expect(pushes).toHaveLength(0);
  });

  it('tells the owner once about a multi-service visit', async () => {
    const first = await book(local('10:00'));
    const second = await book(local('10:30'));
    await confirmBookings(
      deps,
      businessId,
      [first, second].map((b) => ({ id: b.id, clientId, serviceId, staffId })),
      { notifyOwner: true },
    );
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ kind: 'booking.created', bookingId: first.id });
    expect(pushes[0]!.body).toMatch(/^2 services from .* 10:00 am/);
  });

  describe('approval', () => {
    async function needsApproval(startsAt: Date) {
      const booking = await book(startsAt);
      await Booking.updateOne(
        { _id: booking.id },
        { $set: { approvalRequired: true, approvalExpiresAt: new Date(Date.now() + 30 * 60_000) } },
      );
      return booking;
    }

    it('asks the owner once, for a customer request only', async () => {
      const booking = await needsApproval(local('12:00'));
      await confirmBooking(deps, businessId, booking.id, { notifyOwner: true });
      await confirmBooking(deps, businessId, booking.id, { notifyOwner: true });
      expect(kinds()).toEqual(['booking.approval_requested']);
      expect(pushes[0]!.body).toMatch(/Accept or decline by/);

      const own = await needsApproval(local('14:00'));
      await confirmBooking(deps, businessId, own.id);
      expect(kinds()).toEqual(['booking.approval_requested']);
    });

    it('tells the owner when a request expired unanswered', async () => {
      const booking = await needsApproval(local('12:00'));
      await confirmBooking(deps, businessId, booking.id, { notifyOwner: true });
      pushes.length = 0;
      await Booking.updateOne({ _id: booking.id }, { $set: { approvalExpiresAt: new Date(Date.now() - 1000) } });

      expect(await expireApprovalRequests(deps)).toBeGreaterThanOrEqual(1);
      expect(pushes.filter((p) => p.bookingId === booking.id).map((p) => p.kind)).toEqual(['booking.approval_expired']);
    });
  });

  it("tells the owner when the customer cancels, once, and never about the owner's own cancellation", async () => {
    const theirs = await book(local('11:00'));
    const ours = await book(local('15:00'));

    await setBookingOutcome(theirs.id, businessId, BOOKING_STATUS.CANCELLED, { actor: 'customer' });
    await setBookingOutcome(theirs.id, businessId, BOOKING_STATUS.CANCELLED, { actor: 'customer' });
    await setBookingOutcome(ours.id, businessId, BOOKING_STATUS.CANCELLED, { actor: 'business' });

    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ kind: 'booking.cancelled', bookingId: theirs.id, title: `Zara ${stamp} cancelled` });
  });

  it("tells the owner when the customer moves a booking, not when the owner does", async () => {
    const booking = await book(local('11:00'));

    const moved = await rescheduleBooking(deps, { businessId, bookingId: booking.id, clientId, startsAt: local('13:00') });
    expect(moved.ok).toBe(true);
    expect(pushes).toHaveLength(1);
    expect(pushes[0]).toMatchObject({ kind: 'booking.rescheduled', bookingId: booking.id });
    expect(pushes[0]!.body).toMatch(/^Facial from 11:00 am to 1:00 pm on /);

    const ownerMove = await rescheduleBooking(deps, { businessId, bookingId: booking.id, startsAt: local('15:00') });
    expect(ownerMove.ok).toBe(true);
    expect(pushes).toHaveLength(1);
  });

  it('tells the owner once when the confirmation can never reach the customer', async () => {
    const walkIn = await Client.create({ displayName: `No WhatsApp ${stamp}` });
    clients.push(String(walkIn._id));
    const booking = await book(local('17:00'), String(walkIn._id));

    await confirmBooking(deps, businessId, booking.id);
    await confirmBooking(deps, businessId, booking.id);

    expect(kinds()).toEqual(['booking.confirmation_undelivered']);
    expect(pushes[0]!.title).toBe(`Booking confirmation didn't reach No WhatsApp ${stamp}`);
    expect((await Booking.findById(booking.id).lean())?.undeliveredAlertAt).toBeInstanceOf(Date);
  });

  it('tells the owner once when WhatsApp later reports the confirmation failed', async () => {
    const { handleMessageAck } = await import('../src/notifications/ack.js');
    const booking = await book(local('18:00'));
    await confirmBooking(deps, businessId, booking.id);
    pushes.length = 0;

    const sent = await Notification.findOne({ bookingId: booking.id, kind: 'confirmation' }).lean();
    expect(sent?.providerMessageId).toBeTruthy();
    const ack = { providerMessageId: sent!.providerMessageId!, sessionId: 's', status: 'failed' as const, occurredAt: new Date() };
    await handleMessageAck(ack);
    await handleMessageAck(ack);

    expect(kinds()).toEqual(['booking.confirmation_undelivered']);
  });
});
