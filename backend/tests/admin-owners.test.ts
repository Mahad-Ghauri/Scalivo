import type { AddressInfo } from 'node:net';
import express from 'express';
import { Redis } from 'ioredis';
import mongoose from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAdminRouter } from '../src/admin/routes.js';
import { signToken } from '../src/auth/jwt.js';
import { hashPassword } from '../src/auth/passwords.js';
import { createAuthRouter } from '../src/auth/routes.js';
import { forgetSession } from '../src/auth/sessions.js';
import { AdminAction } from '../src/models/AdminAction.js';
import { Business } from '../src/models/Business.js';
import { PasswordReset } from '../src/models/PasswordReset.js';
import { User } from '../src/models/User.js';
import { createPublicRouter } from '../src/public/routes.js';
import { infraReady } from './infra.js';

const ready = await infraReady({ redis: true });

/**
 * Owner accounts from the admin panel: password links, deactivation and
 * ownership transfer, and the token revocation all three depend on.
 */
describe.skipIf(!ready)('admin: owner accounts', () => {
  const stamp = Date.now();
  const email = (who: string) => `${who}-${stamp}@example.test`;
  const PASSWORD = 'original-password';
  let redis: Redis;
  let server: ReturnType<express.Express['listen']>;
  let base: string;
  let businessId: string;
  let otherBusinessId: string;
  let ownerId: string;
  let admin: string;

  const call = async (
    path: string,
    { method = 'GET', body, token = admin }: { method?: string; body?: unknown; token?: string | null } = {},
  ) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
  };

  const login = (who: string, password: string) =>
    call('/auth/login', { method: 'POST', token: null, body: { email: email(who), password } });

  /** A fresh session for the owner, as the app would hold it. */
  const ownerSession = async () => {
    const res = await login('owner', PASSWORD);
    expect(res.status).toBe(200);
    return res.json.token as string;
  };

  const me = (token: string) => call('/auth/me', { token });

  const tokenFrom = (url: string) => new URL(url).hash.replace('#token=', '');

  const redeem = (token: string, password: string) =>
    call('/public/password-reset', { method: 'POST', token: null, body: { token, password } });

  beforeAll(async () => {
    redis = new Redis(process.env.REDIS_URL!, { db: 12 });
    const [b, o] = await Business.create([
      { slug: `owners-a-${stamp}`, name: 'Owners A', category: 'salon' },
      { slug: `owners-b-${stamp}`, name: 'Owners B', category: 'gym' },
    ]);
    businessId = String(b!._id);
    otherBusinessId = String(o!._id);
    await PasswordReset.syncIndexes();
    const adminUser = await User.create({ email: email('admin'), passwordHash: 'x', role: 'admin' });
    admin = signToken({ userId: String(adminUser._id), role: 'admin', businessIds: [] });

    const app = express();
    app.use('/auth', createAuthRouter(redis));
    app.use('/admin', createAdminRouter());
    app.use('/public', createPublicRouter(redis, {} as never));
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    await redis.flushdb();
    await User.deleteMany({ email: { $in: ['owner', 'second', 'staff', 'newcomer'].map(email) } });
    const owner = await User.create({
      email: email('owner'),
      passwordHash: await hashPassword(PASSWORD),
      role: 'owner',
      name: 'First Owner',
      businessIds: [businessId],
      fcmTokens: [`fcm-${stamp}`],
    });
    ownerId = String(owner._id);
    forgetSession(ownerId);
    await AdminAction.deleteMany({ businessId: { $in: [businessId, otherBusinessId] } });
  });

  afterAll(async () => {
    server?.close();
    const users = await User.find({ email: { $in: ['admin', 'owner', 'second', 'staff', 'newcomer'].map(email) } }).select('_id').lean();
    await Promise.all([
      Business.deleteMany({ _id: { $in: [businessId, otherBusinessId] } }),
      AdminAction.deleteMany({ businessId: { $in: [businessId, otherBusinessId] } }),
      PasswordReset.deleteMany({ userId: { $in: users.map((u) => String(u._id)) } }),
      User.deleteMany({ _id: { $in: users.map((u) => u._id) } }),
    ]);
    await Promise.all([mongoose.disconnect(), redis.quit()]);
  });

  describe('sessions', () => {
    it('accepts a token at the current version and refuses one behind it', async () => {
      const token = await ownerSession();
      expect((await me(token)).status).toBe(200);

      await User.updateOne({ _id: ownerId }, { $inc: { tokenVersion: 1 } });
      forgetSession(ownerId);
      expect((await me(token)).status).toBe(401);
      expect((await me(await ownerSession())).status).toBe(200);
    });

    it('treats a token from before versions existed as version 0', async () => {
      expect((await me(signToken({ userId: ownerId, role: 'owner', businessIds: [businessId] }))).status).toBe(200);
    });
  });

  it('lists the business owners on the detail page', async () => {
    const res = await call(`/admin/businesses/${businessId}`);
    expect(res.status).toBe(200);
    expect(res.json.owners).toEqual([expect.objectContaining({ id: ownerId, email: email('owner'), disabled: null })]);
  });

  describe('password links', () => {
    const issue = (userId = ownerId, id = businessId) =>
      call(`/admin/businesses/${id}/owners/${userId}/password-link`, { method: 'POST', body: { reason: 'owner asked on WhatsApp' } });

    it('issues a one-hour link that sets the password once and ends old sessions', async () => {
      const old = await ownerSession();
      const res = await issue();
      expect(res.status).toBe(201);
      const url = res.json.url as string;
      expect(url).toMatch(/\/reset-password#token=[A-Za-z0-9_-]{43}$/);
      const minutes = (new Date(res.json.expiresAt as string).getTime() - Date.now()) / 60_000;
      expect(minutes).toBeGreaterThan(55);
      expect(minutes).toBeLessThanOrEqual(60);
      // Only a hash is stored.
      expect(await PasswordReset.exists({ tokenHash: tokenFrom(url) })).toBeNull();

      expect((await redeem(tokenFrom(url), 'a-brand-new-password')).status).toBe(204);
      expect((await me(old)).status).toBe(401);
      expect((await login('owner', PASSWORD)).status).toBe(401);
      expect((await login('owner', 'a-brand-new-password')).status).toBe(200);

      expect((await redeem(tokenFrom(url), 'another-password')).status).toBe(410);
      const [action] = await AdminAction.find({ businessId, action: 'owner.password_link' }).lean();
      expect(action).toMatchObject({ targetId: ownerId, reason: 'owner asked on WhatsApp' });
      expect(JSON.stringify(action)).not.toContain(tokenFrom(url));
    });

    it('keeps only the newest link alive', async () => {
      const first = tokenFrom((await issue()).json.url as string);
      const second = tokenFrom((await issue()).json.url as string);
      expect((await redeem(first, 'a-brand-new-password')).status).toBe(410);
      expect((await redeem(second, 'a-brand-new-password')).status).toBe(204);
    });

    it('refuses an expired link', async () => {
      const token = tokenFrom((await issue()).json.url as string);
      await PasswordReset.updateMany({ userId: ownerId }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await redeem(token, 'a-brand-new-password')).status).toBe(410);
      expect((await login('owner', PASSWORD)).status).toBe(200);
    });

    it('validates the token shape and the password length', async () => {
      const token = tokenFrom((await issue()).json.url as string);
      expect((await redeem('short', 'a-brand-new-password')).status).toBe(400);
      expect((await redeem(token, 'short')).status).toBe(400);
      expect((await redeem(token, 'a-brand-new-password')).status).toBe(204);
    });

    it('only for an owner of that business', async () => {
      expect((await issue(ownerId, otherBusinessId)).status).toBe(404);
      expect((await issue(String(new mongoose.Types.ObjectId()))).status).toBe(404);
      expect((await issue('not-an-id')).status).toBe(404);
      expect(await PasswordReset.countDocuments({ userId: ownerId })).toBe(0);
    });

    it('requires a reason', async () => {
      const res = await call(`/admin/businesses/${businessId}/owners/${ownerId}/password-link`, { method: 'POST', body: {} });
      expect(res.status).toBe(400);
    });
  });

  describe('deactivation', () => {
    const setAccess = (disabled: boolean, reason = 'fraud report #12 confirmed') =>
      call(`/admin/businesses/${businessId}/owners/${ownerId}/access`, { method: 'PUT', body: { disabled, reason } });

    it('signs the owner out, refuses login and drops push tokens; enabling lets them back in', async () => {
      const token = await ownerSession();
      expect((await setAccess(true)).status).toBe(204);

      expect((await me(token)).status).toBe(401);
      const refused = await login('owner', PASSWORD);
      expect(refused.status).toBe(403);
      expect(refused.json.error).toMatch(/disabled/);
      // A wrong password still gets the generic answer: no hint the account exists.
      expect((await login('owner', 'wrong-password')).status).toBe(401);
      const user = await User.findById(ownerId).lean();
      expect(user?.disabled?.reason).toBe('fraud report #12 confirmed');
      expect(user?.fcmTokens).toEqual([]);

      expect((await setAccess(false, 'cleared after review')).status).toBe(204);
      expect((await me(token)).status).toBe(401);
      expect((await login('owner', PASSWORD)).status).toBe(200);

      const actions = await AdminAction.find({ businessId, targetId: ownerId }).sort({ createdAt: 1 }).lean();
      expect(actions.map((a) => a.action)).toEqual(['owner.disable', 'owner.enable']);
    });

    it('is hidden from owners', async () => {
      const token = await ownerSession();
      const res = await call(`/admin/businesses/${businessId}/owners/${ownerId}/access`, {
        method: 'PUT',
        token,
        body: { disabled: true, reason: 'locking myself out' },
      });
      expect(res.status).toBe(404);
      expect((await User.findById(ownerId).lean())?.disabled).toBeNull();
    });
  });

  describe('ownership transfer', () => {
    const transfer = (body: Record<string, unknown>) =>
      call(`/admin/businesses/${businessId}/owner`, { method: 'POST', body: { reason: 'sold the salon, signed letter', ...body } });

    it('creates the new owner with a setup link and removes the previous one', async () => {
      const old = await ownerSession();
      const res = await transfer({ email: email('newcomer').toUpperCase(), name: 'New Owner' });
      expect(res.status).toBe(201);

      const newcomer = await User.findOne({ email: email('newcomer') }).lean();
      expect(newcomer).toMatchObject({ role: 'owner', name: 'New Owner', businessIds: [businessId] });
      expect(res.json.owners).toEqual([expect.objectContaining({ email: email('newcomer') })]);
      const link = res.json.setupLink as { url: string; expiresAt: string };
      expect(new Date(link.expiresAt).getTime() - Date.now()).toBeGreaterThan(71 * 60 * 60 * 1000);

      const previous = await User.findById(ownerId).lean();
      expect(previous?.businessIds).toEqual([]);
      expect((await me(old)).status).toBe(401);

      expect((await redeem(tokenFrom(link.url), 'newcomer-password')).status).toBe(204);
      const session = await login('newcomer', 'newcomer-password');
      expect(session.status).toBe(200);

      const [action] = await AdminAction.find({ businessId, action: 'owner.transfer' }).lean();
      expect(action?.detail).toEqual({ from: [email('owner')], to: email('newcomer'), newAccount: true });
    });

    it('adds the business to an existing owner, without a link, and signs them in afresh', async () => {
      const second = await User.create({
        email: email('second'),
        passwordHash: await hashPassword(PASSWORD),
        role: 'owner',
        businessIds: [otherBusinessId],
      });
      const before = (await login('second', PASSWORD)).json.token as string;

      const res = await transfer({ email: email('second') });
      expect(res.status).toBe(201);
      expect(res.json.setupLink).toBeNull();
      expect((await User.findById(second._id).lean())?.businessIds).toEqual([otherBusinessId, businessId]);
      expect((await me(before)).status).toBe(401);
      expect((await User.findById(ownerId).lean())?.businessIds).toEqual([]);
    });

    it('refuses a staff account, a disabled one, or the current owner', async () => {
      await User.create({ email: email('staff'), passwordHash: 'x', role: 'staff', businessIds: [businessId] });
      expect((await transfer({ email: email('staff') })).status).toBe(409);
      expect((await transfer({ email: email('owner') })).status).toBe(409);
      await User.create({
        email: email('second'),
        passwordHash: 'x',
        role: 'owner',
        disabled: { at: new Date(), reason: 'fraud' },
      });
      expect((await transfer({ email: email('second') })).status).toBe(409);

      expect((await User.findById(ownerId).lean())?.businessIds).toEqual([businessId]);
      expect(await AdminAction.countDocuments({ businessId, action: 'owner.transfer' })).toBe(0);
    });

    it('validates the email and 404s an unknown business', async () => {
      expect((await transfer({ email: 'not-an-email' })).status).toBe(400);
      const res = await call(`/admin/businesses/${new mongoose.Types.ObjectId()}/owner`, {
        method: 'POST',
        body: { email: email('newcomer'), reason: 'sold the salon' },
      });
      expect(res.status).toBe(404);
      expect(await User.exists({ email: email('newcomer') })).toBeNull();
    });
  });
});
