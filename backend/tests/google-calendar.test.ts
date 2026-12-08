import type { AddressInfo } from 'node:net';
import express from 'express';
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Google Calendar two-way sync (google/). Google itself is replaced by an
 * in-memory fake behind the client's swappable transport, so every case —
 * expired sync tokens, a 409 on a retried insert, a revoked refresh token — is
 * exercised without a network.
 */

vi.hoisted(() => {
  process.env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  process.env.GOOGLE_REDIRECT_URI = 'http://localhost:3000/public/google-calendar/callback';
});

const push = vi.hoisted(() => ({ pushToOwners: vi.fn(async () => 1) }));
vi.mock('../src/push/fcm.js', async (original) => ({
  ...(await original<typeof import('../src/push/fcm.js')>()),
  ...push,
}));

const { env } = await import('../src/config/env.js');
const { signToken } = await import('../src/auth/jwt.js');
const { useGoogleFetch } = await import('../src/google/api.js');
const { GOOGLE_SCOPES } = await import('../src/google/config.js');
const { seal, open } = await import('../src/google/seal.js');
const { signState, verifyState, STATE_TTL_MS } = await import('../src/google/state.js');
const { busyInterval, syncWindow, GOOGLE_BLOCK_REASON } = await import('../src/google/inbound.js');
const { eventIdFor, backoffMs } = await import('../src/google/outbound.js');
const { syncConnection } = await import('../src/google/sync.js');
const { forgetAccessToken } = await import('../src/google/tokens.js');
const { createGoogleCalendarRouter, createGoogleCalendarCallbackRouter } = await import('../src/google/routes.js');
const { createCalendarRouter } = await import('../src/calendar/routes.js');
const { isBlocked } = await import('../src/bookings/availability.js');
const { BlockedTime } = await import('../src/models/BlockedTime.js');
const { Booking } = await import('../src/models/Booking.js');
const { Business } = await import('../src/models/Business.js');
const { Client } = await import('../src/models/Client.js');
const { GoogleCalendarConnection } = await import('../src/models/GoogleCalendarConnection.js');
const { GoogleEventLink } = await import('../src/models/GoogleEventLink.js');
const { Service } = await import('../src/models/Service.js');
const { Staff } = await import('../src/models/Staff.js');
const { User } = await import('../src/models/User.js');
const { infraReady } = await import('./infra.js');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// ---------------------------------------------------------------------------
// A fake Google: OAuth token endpoint, calendar list, and events with sync tokens.

interface FakeEvent {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  start?: { dateTime?: string; date?: string; timeZone?: string };
  end?: { dateTime?: string; date?: string; timeZone?: string };
  transparency?: string;
  attendees?: { self?: boolean; responseStatus?: string }[];
  extendedProperties?: { private?: Record<string, string> };
}

class FakeGoogle {
  calendars = [
    { id: 'owner@example.test', summary: 'Owner', primary: true, accessRole: 'owner' },
    { id: 'ayesha-cal', summary: 'Ayesha', accessRole: 'writer' },
    { id: 'holidays-cal', summary: 'Holidays (read only)', accessRole: 'reader' },
  ];
  events = new Map<string, Map<string, FakeEvent>>();
  /** Changes since the last sync token, per calendar. */
  changes = new Map<string, FakeEvent[]>();
  tokenGen = 0;
  validSyncTokens = new Set<string>();
  revoked: string[] = [];
  refreshDenied = false;
  grantedScope = GOOGLE_SCOPES.join(' ');
  failWrites = 0;
  calls: { method: string; path: string }[] = [];

  cal(id: string) {
    if (!this.events.has(id)) this.events.set(id, new Map());
    if (!this.changes.has(id)) this.changes.set(id, []);
    return this.events.get(id)!;
  }

  /** What an owner does in Google: add, edit or delete an event. */
  put(calendarId: string, event: FakeEvent) {
    this.cal(calendarId).set(event.id, event);
    this.changes.get(calendarId)!.push(event);
  }
  remove(calendarId: string, id: string) {
    const existing = this.cal(calendarId).get(id);
    if (!existing) return;
    const gone = { ...existing, status: 'cancelled' };
    this.cal(calendarId).set(id, gone);
    this.changes.get(calendarId)!.push(gone);
  }
  live(calendarId: string) {
    return [...this.cal(calendarId).values()].filter((e) => e.status !== 'cancelled');
  }

  private respond(status: number, body?: unknown): Response {
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  handle = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    this.calls.push({ method, path: u.pathname });
    if (u.host === 'oauth2.googleapis.com' && u.pathname === '/token') {
      const form = new URLSearchParams(String(init.body));
      if (form.get('grant_type') === 'authorization_code') {
        if (form.get('code') !== 'good-code') return this.respond(400, { error: 'invalid_grant' });
        return this.respond(200, {
          access_token: 'access-1',
          expires_in: 3600,
          refresh_token: 'refresh-secret-1',
          scope: this.grantedScope,
        });
      }
      if (this.refreshDenied) return this.respond(400, { error: 'invalid_grant' });
      return this.respond(200, { access_token: `access-${++this.tokenGen}`, expires_in: 3600 });
    }
    if (u.host === 'oauth2.googleapis.com' && u.pathname === '/revoke') {
      this.revoked.push(new URLSearchParams(String(init.body)).get('token')!);
      return this.respond(200, {});
    }
    const path = u.pathname.replace('/calendar/v3', '');
    if (path === '/users/me/calendarList') return this.respond(200, { items: this.calendars });

    const match = /^\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(path);
    if (!match) return this.respond(404, { error: { message: 'unknown endpoint' } });
    const calendarId = decodeURIComponent(match[1]!);
    const eventId = match[2] ? decodeURIComponent(match[2]) : null;
    const store = this.cal(calendarId);

    if (method === 'GET') {
      const syncToken = u.searchParams.get('syncToken');
      let items: FakeEvent[];
      if (syncToken) {
        if (!this.validSyncTokens.has(syncToken)) return this.respond(410, { error: { message: 'Sync token is no longer valid' } });
        items = this.changes.get(calendarId)!;
      } else {
        expect(u.searchParams.get('timeMin')).toBeTruthy();
        items = this.live(calendarId);
      }
      this.changes.set(calendarId, []);
      const next = `sync-${calendarId}-${++this.tokenGen}`;
      this.validSyncTokens.add(next);
      // Two pages, to prove paging is followed.
      const pageToken = u.searchParams.get('pageToken');
      const half = Math.ceil(items.length / 2);
      if (!pageToken && items.length > 1) return this.respond(200, { items: items.slice(0, half), nextPageToken: 'p2' });
      return this.respond(200, { items: pageToken ? items.slice(half) : items, nextSyncToken: next });
    }

    if (this.failWrites > 0) {
      this.failWrites--;
      return this.respond(503, { error: { message: 'backend error' } });
    }
    const body = init.body ? (JSON.parse(String(init.body)) as FakeEvent) : null;
    if (method === 'POST') {
      if (store.has(body!.id)) return this.respond(409, { error: { message: 'The requested identifier already exists.' } });
      this.put(calendarId, body!);
      return this.respond(200, body);
    }
    if (method === 'PUT') {
      if (!store.has(eventId!)) return this.respond(404, { error: { message: 'Not Found' } });
      this.put(calendarId, { ...body!, id: eventId! });
      return this.respond(200, body);
    }
    if (method === 'DELETE') {
      if (!store.has(eventId!) || store.get(eventId!)!.status === 'cancelled') return this.respond(410, { error: { message: 'Resource has been deleted' } });
      this.remove(calendarId, eventId!);
      return new Response(null, { status: 204 });
    }
    return this.respond(405, {});
  };
}

// ---------------------------------------------------------------------------
// Pure pieces: no database.

describe('google calendar: pure pieces', () => {
  it('seals refresh tokens so the database never holds them in the clear', () => {
    const sealed = seal('refresh-secret');
    expect(sealed).not.toContain('refresh-secret');
    expect(open(sealed)).toBe('refresh-secret');
    expect(seal('refresh-secret')).not.toBe(sealed); // fresh IV each time
    const [v, iv, tag, body] = sealed.split('.');
    expect(open([v, iv, tag, `${body}x`].join('.'))).toBeNull();
    expect(open('garbage')).toBeNull();
  });

  it('signs the OAuth state, refuses tampering, and expires it after ten minutes', () => {
    const now = Date.now();
    const state = signState({ businessId: 'b1', userId: 'u1' }, now);
    expect(verifyState(state, now + 1000)).toEqual({ businessId: 'b1', userId: 'u1' });
    expect(verifyState(state, now + STATE_TTL_MS + 1)).toBeNull();
    const [body, sig] = state.split('.');
    const forged = Buffer.from(JSON.stringify({ b: 'b2', u: 'u1', e: now + STATE_TTL_MS })).toString('base64url');
    expect(verifyState(`${forged}.${sig}`, now)).toBeNull();
    expect(verifyState(`${body}.${sig}x`, now)).toBeNull();
    expect(verifyState('nonsense', now)).toBeNull();
  });

  it('turns Google events into busy intervals, ignoring what blocks nothing', () => {
    const now = new Date('2026-12-10T05:00:00Z');
    const window = syncWindow(now);
    const at = (h: number) => new Date(now.getTime() + h * HOUR).toISOString();
    const timed = { id: 'a', start: { dateTime: at(2) }, end: { dateTime: at(3) } };
    expect(busyInterval(timed, 'Asia/Karachi', window)).toEqual({ start: new Date(at(2)), end: new Date(at(3)) });
    expect(busyInterval({ ...timed, status: 'cancelled' }, 'Asia/Karachi', window)).toBeNull();
    expect(busyInterval({ ...timed, transparency: 'transparent' }, 'Asia/Karachi', window)).toBeNull();
    expect(busyInterval({ ...timed, attendees: [{ self: true, responseStatus: 'declined' }] }, 'Asia/Karachi', window)).toBeNull();
    expect(
      busyInterval({ ...timed, extendedProperties: { private: { scalivoBookingId: 'x' } } }, 'Asia/Karachi', window),
    ).toBeNull();
    // All-day: midnight to midnight in the business's zone (PKT = UTC+5), end date exclusive.
    expect(busyInterval({ id: 'd', start: { date: '2026-12-12' }, end: { date: '2026-12-13' } }, 'Asia/Karachi', window)).toEqual({
      start: new Date('2026-12-11T19:00:00Z'),
      end: new Date('2026-12-12T19:00:00Z'),
    });
    // Beyond the 60-day horizon.
    expect(busyInterval({ id: 'f', start: { dateTime: at(24 * 90) }, end: { dateTime: at(24 * 90 + 1) } }, 'Asia/Karachi', window)).toBeNull();
  });

  it('chooses valid base32hex event ids and backs off exponentially', () => {
    const id = eventIdFor('65a1b2c3d4e5f60718293a4b', 33);
    expect(id).toMatch(/^[0-9a-v]{5,1024}$/);
    expect(eventIdFor('65a1b2c3d4e5f60718293a4b', 0)).not.toBe(id);
    expect([1, 2, 3, 20].map(backoffMs)).toEqual([MINUTE, 2 * MINUTE, 4 * MINUTE, 6 * HOUR]);
  });
});

// ---------------------------------------------------------------------------

const ready = await infraReady({ replicaSet: true });

describe.skipIf(!ready)('google calendar sync', () => {
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  let google: FakeGoogle;
  let businessId: string;
  let ownerId: string;
  let ayesha: string;
  let bilal: string;
  let serviceId: string;
  let clientId: string;
  let token: string;
  let base: string;
  let server: ReturnType<express.Express['listen']>;
  /** Noon tomorrow, Karachi. */
  const now = new Date(Math.ceil(Date.now() / DAY) * DAY + 7 * HOUR);
  const at = (hours: number) => new Date(now.getTime() + hours * HOUR);

  const call = (path: string, method = 'GET', body?: unknown, bearer: string | null = token) =>
    fetch(`${base}${path}`, {
      method,
      redirect: 'manual',
      headers: {
        ...(bearer && { Authorization: `Bearer ${bearer}` }),
        ...(body !== undefined && { 'Content-Type': 'application/json' }),
      },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10_000),
    });

  const pushes = () =>
    (push.pushToOwners.mock.calls as unknown as [string, Record<string, unknown>][])
      .filter(([id]) => id === businessId)
      .map(([, m]) => m);

  const blocks = () => BlockedTime.find({ businessId, source: 'google' }).sort({ startsAt: 1 }).lean();

  async function connect(): Promise<void> {
    const res = await call(`/businesses/${businessId}/google-calendar/connect`, 'POST');
    expect(res.status).toBe(200);
    const { url } = (await res.json()) as { url: string };
    const state = new URL(url).searchParams.get('state')!;
    const back = await call(`/public/google-calendar/callback?state=${encodeURIComponent(state)}&code=good-code`, 'GET', undefined, null);
    expect(back.status).toBe(303);
    expect(back.headers.get('location')).toBe(`${env.WEB_URL}/google-calendar/connected?result=connected`);
  }

  async function map(calendars: { calendarId: string; staffId: string | null }[], includePhone?: boolean) {
    const res = await call(`/businesses/${businessId}/google-calendar`, 'PUT', {
      calendars,
      ...(includePhone !== undefined && { includePhone }),
    });
    expect(res.status).toBe(200);
  }

  const booking = (startsAt: Date, staffId = ayesha, extra: Record<string, unknown> = {}) =>
    Booking.create({
      businessId,
      staffId,
      clientId,
      serviceId,
      startsAt,
      durationMinutes: 60,
      priceMinor: 250000,
      source: 'owner',
      status: 'confirmed',
      ...extra,
    });

  beforeAll(async () => {
    const business = await Business.create({
      name: 'Glow Studio',
      slug: `google-cal-${stamp}`,
      category: 'salon',
      timezone: 'Asia/Karachi',
    });
    businessId = String(business._id);
    const owner = await User.create({
      email: `google-cal-${stamp}@example.test`,
      passwordHash: 'x',
      role: 'owner',
      businessIds: [businessId],
    });
    ownerId = String(owner._id);
    [ayesha, bilal] = (
      await Staff.create([
        { businessId, name: 'Ayesha' },
        { businessId, name: 'Bilal' },
      ])
    ).map((s) => String(s._id)) as [string, string];
    serviceId = String((await Service.create({ businessId, name: 'Facial', durationMinutes: 60, priceMinor: 250000 }))._id);
    clientId = String((await Client.create({ phone: `9230055${String(Date.now()).slice(-5)}`, displayName: 'Zara' }))._id);
    await Promise.all([BlockedTime.syncIndexes(), GoogleEventLink.syncIndexes(), GoogleCalendarConnection.syncIndexes()]);

    token = signToken({ userId: ownerId, role: 'owner', businessIds: [businessId] });
    const app = express();
    app.use('/businesses', createGoogleCalendarRouter());
    app.use('/businesses', createCalendarRouter(null as never, null as never));
    app.use('/public', createGoogleCalendarCallbackRouter());
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    google = new FakeGoogle();
    useGoogleFetch(google.handle);
    forgetAccessToken(businessId);
    push.pushToOwners.mockClear();
  });

  afterEach(async () => {
    await Promise.all([
      BlockedTime.deleteMany({ businessId }),
      Booking.deleteMany({ businessId }),
      GoogleEventLink.deleteMany({ businessId }),
      GoogleCalendarConnection.deleteMany({ businessId }),
    ]);
    env.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
  });

  afterAll(async () => {
    useGoogleFetch(null);
    await Promise.all([
      Business.deleteOne({ _id: businessId }),
      User.deleteOne({ _id: ownerId }),
      Staff.deleteMany({ businessId }),
      Service.deleteMany({ businessId }),
      Client.deleteOne({ _id: clientId }),
    ]);
    server?.close();
    await mongoose.disconnect();
  });

  describe('connecting', () => {
    it('answers 503 everywhere when the server has no Google client configured', async () => {
      env.GOOGLE_CLIENT_ID = undefined;
      expect((await call(`/businesses/${businessId}/google-calendar/connect`, 'POST')).status).toBe(503);
      expect((await call(`/businesses/${businessId}/google-calendar/sync`, 'POST')).status).toBe(503);
      const status = (await (await call(`/businesses/${businessId}/google-calendar`)).json()) as { configured: boolean };
      expect(status.configured).toBe(false);
      expect((await syncConnection(businessId)).skipped).toBe('not_configured');
    });

    it('is owner-only: staff, other tenants and admins cannot connect', async () => {
      const staffToken = signToken({ userId: 'staff-user', role: 'staff', businessIds: [businessId] });
      const other = signToken({ userId: ownerId, role: 'owner', businessIds: ['0123456789abcdef01234567'] });
      const admin = signToken({ userId: 'admin-user', role: 'admin', businessIds: [] });
      expect((await call(`/businesses/${businessId}/google-calendar/connect`, 'POST', undefined, staffToken)).status).toBe(404);
      expect((await call(`/businesses/${businessId}/google-calendar`, 'GET', undefined, staffToken)).status).toBe(404);
      expect((await call(`/businesses/${businessId}/google-calendar`, 'DELETE', undefined, other)).status).toBe(404);
      expect((await call(`/businesses/${businessId}/google-calendar/connect`, 'POST', undefined, admin)).status).toBe(403);
    });

    it('builds a consent URL for offline access with the two narrow scopes', async () => {
      const { url } = (await (await call(`/businesses/${businessId}/google-calendar/connect`, 'POST')).json()) as { url: string };
      const u = new URL(url);
      expect(u.origin + u.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
      expect(u.searchParams.get('access_type')).toBe('offline');
      expect(u.searchParams.get('prompt')).toBe('consent');
      expect(u.searchParams.get('scope')).toBe(GOOGLE_SCOPES.join(' '));
      expect(u.searchParams.get('redirect_uri')).toBe(env.GOOGLE_REDIRECT_URI);
      expect(verifyState(u.searchParams.get('state')!)).toEqual({ businessId, userId: ownerId });
    });

    it('stores the refresh token sealed, and reports the account', async () => {
      await connect();
      const row = await GoogleCalendarConnection.findOne({ businessId }).lean();
      expect(row?.refreshTokenSealed).not.toContain('refresh-secret-1');
      expect(open(row!.refreshTokenSealed)).toBe('refresh-secret-1');
      expect(row?.accountEmail).toBe('owner@example.test');

      const status = (await (await call(`/businesses/${businessId}/google-calendar`)).json()) as {
        connection: { accountEmail: string; status: string };
        available: { id: string; writable: boolean }[];
        staff: { name: string }[];
      };
      expect(status.connection).toMatchObject({ accountEmail: 'owner@example.test', status: 'active' });
      expect(status.available.map((c) => [c.id, c.writable])).toEqual([
        ['owner@example.test', true],
        ['ayesha-cal', true],
        ['holidays-cal', false],
      ]);
      expect(status.staff.map((s) => s.name)).toEqual(['Ayesha', 'Bilal']);
      expect(JSON.stringify(status)).not.toContain('refresh-secret');
    });

    it('refuses an expired or forged state, a denial, and a consent with a scope unticked', async () => {
      const expired = signState({ businessId, userId: ownerId }, Date.now() - STATE_TTL_MS - 1);
      const outcome = async (qs: string) =>
        (await call(`/public/google-calendar/callback?${qs}`, 'GET', undefined, null)).headers.get('location');
      expect(await outcome(`state=${expired}&code=good-code`)).toMatch(/result=expired$/);
      expect(await outcome(`state=forged.sig&code=good-code`)).toMatch(/result=expired$/);
      const fresh = signState({ businessId, userId: ownerId });
      expect(await outcome(`state=${fresh}&error=access_denied`)).toMatch(/result=denied$/);
      google.grantedScope = GOOGLE_SCOPES[1];
      expect(await outcome(`state=${fresh}&code=good-code`)).toMatch(/result=scope$/);
      expect(google.revoked).toEqual(['refresh-secret-1']);
      // A user who no longer owns the business.
      const stranger = signState({ businessId, userId: '0123456789abcdef01234567' });
      google.grantedScope = GOOGLE_SCOPES.join(' ');
      expect(await outcome(`state=${stranger}&code=good-code`)).toMatch(/result=error$/);
      expect(await GoogleCalendarConnection.exists({ businessId })).toBeNull();
    });
  });

  describe('mapping', () => {
    it('allows one calendar per staff member and per calendar, from the connected account only', async () => {
      await connect();
      const put = (calendars: unknown) => call(`/businesses/${businessId}/google-calendar`, 'PUT', { calendars });
      expect((await put([{ calendarId: 'ayesha-cal', staffId: ayesha }, { calendarId: 'owner@example.test', staffId: ayesha }])).status).toBe(400);
      expect((await put([{ calendarId: 'ayesha-cal', staffId: ayesha }, { calendarId: 'ayesha-cal', staffId: bilal }])).status).toBe(400);
      expect((await put([{ calendarId: 'not-mine', staffId: ayesha }])).status).toBe(400);
      expect((await put([{ calendarId: 'ayesha-cal', staffId: '0123456789abcdef01234567' }])).status).toBe(400);
      await map([
        { calendarId: 'ayesha-cal', staffId: ayesha },
        { calendarId: 'holidays-cal', staffId: null },
      ]);
      const row = await GoogleCalendarConnection.findOne({ businessId }).lean();
      expect(row?.calendars.map((c) => [c.calendarId, c.staffId, c.summary, c.writable])).toEqual([
        ['ayesha-cal', ayesha, 'Ayesha', true],
        ['holidays-cal', null, 'Holidays (read only)', false],
      ]);
    });
  });

  describe('Google → Scalivo', () => {
    beforeEach(async () => {
      await connect();
      await map([
        { calendarId: 'ayesha-cal', staffId: ayesha },
        { calendarId: 'holidays-cal', staffId: null },
      ]);
    });

    it('blocks busy time for the mapped staff member, and availability honours it', async () => {
      google.put('ayesha-cal', { id: 'dentist', summary: 'Dentist', start: { dateTime: at(2).toISOString() }, end: { dateTime: at(3).toISOString() } });
      google.put('ayesha-cal', { id: 'free', start: { dateTime: at(4).toISOString() }, end: { dateTime: at(5).toISOString() }, transparency: 'transparent' });
      google.put('holidays-cal', { id: 'eid', start: { date: '2099-01-01' }, end: { date: '2099-01-02' } });
      google.put('holidays-cal', {
        id: 'closed',
        start: { date: at(48).toISOString().slice(0, 10) },
        end: { date: at(72).toISOString().slice(0, 10) },
      });

      const result = await syncConnection(businessId, { now, inbound: true });
      expect(result.ok).toBe(true);
      const rows = await blocks();
      expect(rows.map((b) => [b.externalEventId, b.staffId, b.reason])).toEqual([
        ['dentist', ayesha, GOOGLE_BLOCK_REASON],
        ['closed', null, GOOGLE_BLOCK_REASON],
      ]);
      // The event title is not copied into Scalivo.
      expect(JSON.stringify(rows)).not.toContain('Dentist');

      const slot = { start: at(2.5), end: at(3.5) };
      expect(await isBlocked(businessId, ayesha, slot)).toBe(true);
      expect(await isBlocked(businessId, bilal, slot)).toBe(false);
      expect(await isBlocked(businessId, ayesha, { start: at(4), end: at(5) })).toBe(false);
      // The whole-business calendar's all-day event blocks everyone.
      const closed = rows[1]!;
      expect(await isBlocked(businessId, bilal, { start: closed.startsAt, end: new Date(closed.startsAt.getTime() + HOUR) })).toBe(true);
    });

    it('syncs incrementally: edits move the block, cancellations remove it, its own events are ignored', async () => {
      google.put('ayesha-cal', { id: 'gym', start: { dateTime: at(2).toISOString() }, end: { dateTime: at(3).toISOString() } });
      await syncConnection(businessId, { now, inbound: true });
      const fullCalls = google.calls.filter((c) => c.method === 'GET' && c.path.includes('/events')).length;

      google.put('ayesha-cal', { id: 'gym', start: { dateTime: at(5).toISOString() }, end: { dateTime: at(6).toISOString() } });
      google.put('ayesha-cal', {
        id: 'echo',
        start: { dateTime: at(8).toISOString() },
        end: { dateTime: at(9).toISOString() },
        extendedProperties: { private: { scalivoBookingId: 'whatever' } },
      });
      await syncConnection(businessId, { now: new Date(now.getTime() + 5 * MINUTE), inbound: true });
      expect((await blocks()).map((b) => [b.externalEventId, b.startsAt.toISOString()])).toEqual([['gym', at(5).toISOString()]]);
      // Incremental requests carry the sync token.
      const row = await GoogleCalendarConnection.findOne({ businessId }).lean();
      expect(row?.calendars[0]?.syncToken).toMatch(/^sync-ayesha-cal-/);
      expect(google.calls.filter((c) => c.method === 'GET' && c.path.includes('/events')).length).toBeGreaterThan(fullCalls);

      google.remove('ayesha-cal', 'gym');
      await syncConnection(businessId, { now: new Date(now.getTime() + 10 * MINUTE), inbound: true });
      expect(await blocks()).toEqual([]);
    });

    it('falls back to a full sync when Google says the sync token expired (410), dropping what vanished', async () => {
      google.put('ayesha-cal', { id: 'a', start: { dateTime: at(2).toISOString() }, end: { dateTime: at(3).toISOString() } });
      google.put('ayesha-cal', { id: 'b', start: { dateTime: at(4).toISOString() }, end: { dateTime: at(5).toISOString() } });
      await syncConnection(businessId, { now, inbound: true });
      expect(await blocks()).toHaveLength(2);

      // Google forgets our token, and meanwhile "b" disappeared without a trace.
      google.validSyncTokens.clear();
      google.cal('ayesha-cal').delete('b');
      google.changes.set('ayesha-cal', []);
      await syncConnection(businessId, { now: new Date(now.getTime() + 5 * MINUTE), inbound: true });
      expect((await blocks()).map((b) => b.externalEventId)).toEqual(['a']);
    });

    it('never cancels an appointment under a new Google event; pushes the owner once', async () => {
      const appointment = await booking(at(2));
      google.put('ayesha-cal', { id: 'clash', start: { dateTime: at(1.5).toISOString() }, end: { dateTime: at(2.5).toISOString() } });
      await syncConnection(businessId, { now, inbound: true });

      expect((await Booking.findById(appointment._id).lean())?.status).toBe('confirmed');
      expect(pushes()).toEqual([
        expect.objectContaining({
          title: 'Google Calendar clash',
          kind: 'calendar.conflict',
          route: '/appointment',
          bookingId: String(appointment._id),
          startsAt: appointment.startsAt,
          channel: 'scalivo.bookings',
        }),
      ]);
      expect(String(pushes()[0]!.body)).toMatch(/^Ayesha is busy in Google Calendar during Facial with Zara/);

      // Seen again, by incremental and by a full resync: no second push.
      google.put('ayesha-cal', { id: 'clash', start: { dateTime: at(1.5).toISOString() }, end: { dateTime: at(2.75).toISOString() } });
      await syncConnection(businessId, { now: new Date(now.getTime() + 5 * MINUTE), inbound: true });
      google.validSyncTokens.clear();
      await syncConnection(businessId, { now: new Date(now.getTime() + 10 * MINUTE), inbound: true });
      expect(pushes()).toHaveLength(1);
    });

    it('re-pointing a calendar to another staff member moves its blocks', async () => {
      google.put('ayesha-cal', { id: 'x', start: { dateTime: at(2).toISOString() }, end: { dateTime: at(3).toISOString() } });
      await syncConnection(businessId, { now, inbound: true });
      await map([{ calendarId: 'ayesha-cal', staffId: bilal }]);
      expect(await blocks()).toEqual([]);
      await syncConnection(businessId, { now, inbound: true });
      expect((await blocks()).map((b) => b.staffId)).toEqual([bilal]);
    });

    it('a Google block cannot be deleted from the Scalivo diary', async () => {
      google.put('ayesha-cal', { id: 'x', start: { dateTime: at(2).toISOString() }, end: { dateTime: at(3).toISOString() } });
      await syncConnection(businessId, { now, inbound: true });
      const [block] = await blocks();
      const res = await call(`/businesses/${businessId}/blocked-time/${block!._id}`, 'DELETE');
      expect(res.status).toBe(409);
      expect(await blocks()).toHaveLength(1);
    });
  });

  describe('Scalivo → Google', () => {
    beforeEach(async () => {
      await connect();
      await map([
        { calendarId: 'ayesha-cal', staffId: ayesha },
        { calendarId: 'owner@example.test', staffId: null },
      ]);
    });

    const event = async (calendarId: string) => google.live(calendarId);
    /** A booking change, stamped on the suite's clock (which runs a day ahead of the real one). */
    const change = (id: unknown, set: Record<string, unknown>, at: Date) =>
      Booking.updateOne({ _id: id }, { $set: { ...set, updatedAt: at } }, { timestamps: false });

    it('creates, updates on reschedule, and deletes on cancel', async () => {
      const appointment = await booking(at(3));
      await syncConnection(businessId, { now, inbound: false });
      let [created] = await event('ayesha-cal');
      expect(created).toMatchObject({
        id: eventIdFor(String(appointment._id), 0),
        summary: 'Facial — Zara',
        extendedProperties: { private: { scalivoBookingId: String(appointment._id), scalivoBusinessId: businessId } },
        start: { timeZone: 'Asia/Karachi' },
      });
      expect(new Date(created!.start!.dateTime!).getTime()).toBe(at(3).getTime());
      expect(new Date(created!.end!.dateTime!).getTime()).toBe(at(4).getTime());
      // No phone number unless the owner turns it on.
      expect(created!.description).not.toMatch(/Phone/);

      // Rescheduled.
      await change(appointment._id, { startsAt: at(5) }, new Date(now.getTime() + 30_000));
      await syncConnection(businessId, { now: new Date(now.getTime() + MINUTE), inbound: false });
      [created] = await event('ayesha-cal');
      expect(new Date(created!.start!.dateTime!).getTime()).toBe(at(5).getTime());
      expect(await event('ayesha-cal')).toHaveLength(1);

      // Cancelled.
      await change(appointment._id, { status: 'cancelled' }, new Date(now.getTime() + 90_000));
      await syncConnection(businessId, { now: new Date(now.getTime() + 2 * MINUTE), inbound: false });
      expect(await event('ayesha-cal')).toEqual([]);
      expect(await GoogleEventLink.exists({ businessId, bookingId: String(appointment._id) })).toBeNull();
    });

    it('is idempotent: a second pass writes nothing, and its own events never come back as blocks', async () => {
      await booking(at(3));
      await syncConnection(businessId, { now, inbound: true });
      const writes = () => google.calls.filter((c) => c.method !== 'GET').length;
      const before = writes();
      await syncConnection(businessId, { now: new Date(now.getTime() + 6 * MINUTE), inbound: true });
      expect(writes()).toBe(before);
      expect(await blocks()).toEqual([]);
    });

    it('a retried insert that already landed (409) updates instead of duplicating', async () => {
      const appointment = await booking(at(3));
      // As if a previous pass inserted the event and crashed before recording it.
      google.put('ayesha-cal', { id: eventIdFor(String(appointment._id), 0), summary: 'stale' });
      await syncConnection(businessId, { now, inbound: false });
      const events = await event('ayesha-cal');
      expect(events).toHaveLength(1);
      expect(events[0]!.summary).toBe('Facial — Zara');
    });

    it('falls back to the whole-business calendar, moves an event when re-assigned, and includes the phone when asked', async () => {
      const appointment = await booking(at(3), bilal);
      await syncConnection(businessId, { now, inbound: false });
      expect(await event('owner@example.test')).toHaveLength(1);

      await map(
        [
          { calendarId: 'ayesha-cal', staffId: ayesha },
          { calendarId: 'owner@example.test', staffId: null },
        ],
        true,
      );
      await change(appointment._id, { staffId: ayesha }, new Date(now.getTime() + 30_000));
      await syncConnection(businessId, { now: new Date(now.getTime() + MINUTE), inbound: false });
      expect(await event('owner@example.test')).toEqual([]);
      const [moved] = await event('ayesha-cal');
      expect(moved!.id).toBe(eventIdFor(String(appointment._id), 1));
      expect(moved!.description).toMatch(/Phone: \+9230055/);
    });

    it('retries a failed write with backoff, without failing anything else', async () => {
      const appointment = await booking(at(3));
      google.failWrites = 1;
      const first = await syncConnection(businessId, { now, inbound: false });
      expect(first.outbound).toMatchObject({ failed: 1, written: 0 });
      const link = await GoogleEventLink.findOne({ businessId, bookingId: String(appointment._id) }).lean();
      expect(link).toMatchObject({ state: 'failed', attempts: 1 });
      expect(link!.nextAttemptAt!.getTime()).toBe(now.getTime() + MINUTE);
      const status = await GoogleCalendarConnection.findOne({ businessId }).lean();
      expect(status?.lastSyncOk).toBe(false);

      // Not yet due: nothing written.
      await syncConnection(businessId, { now: new Date(now.getTime() + 30_000), inbound: false });
      expect(await event('ayesha-cal')).toEqual([]);
      // Due: written.
      await syncConnection(businessId, { now: new Date(now.getTime() + 2 * MINUTE), inbound: false });
      expect(await event('ayesha-cal')).toHaveLength(1);
      expect((await GoogleEventLink.findOne({ businessId }).lean())?.state).toBe('synced');
    });

    it('a revoked refresh token stops sync and asks the owner to reconnect', async () => {
      google.refreshDenied = true;
      forgetAccessToken(businessId);
      const result = await syncConnection(businessId, { now, inbound: true });
      expect(result.skipped).toBe('reconnect');
      const row = await GoogleCalendarConnection.findOne({ businessId }).lean();
      expect(row?.status).toBe('reconnect');
      expect((await call(`/businesses/${businessId}/google-calendar/sync`, 'POST')).status).toBe(409);
    });
  });

  describe('disconnecting', () => {
    it('deletes upcoming events from Google, revokes the token, and frees the blocked time', async () => {
      await connect();
      await map([{ calendarId: 'ayesha-cal', staffId: ayesha }]);
      await booking(at(3));
      google.put('ayesha-cal', { id: 'busy', start: { dateTime: at(6).toISOString() }, end: { dateTime: at(7).toISOString() } });
      await syncConnection(businessId, { inbound: true });
      expect(await blocks()).toHaveLength(1);
      expect(google.live('ayesha-cal').some((e) => e.extendedProperties?.private?.scalivoBookingId)).toBe(true);

      expect((await call(`/businesses/${businessId}/google-calendar`, 'DELETE')).status).toBe(204);
      expect(await blocks()).toEqual([]);
      expect(await GoogleEventLink.countDocuments({ businessId })).toBe(0);
      expect(await GoogleCalendarConnection.exists({ businessId })).toBeNull();
      expect(google.revoked).toContain('refresh-secret-1');
      expect(google.live('ayesha-cal').map((e) => e.id)).toEqual(['busy']);
      expect(await isBlocked(businessId, ayesha, { start: at(6), end: at(7) })).toBe(false);
    });
  });
});
