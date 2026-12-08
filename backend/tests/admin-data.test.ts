import type { AddressInfo } from 'node:net';
import express from 'express';
import mongoose from 'mongoose';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { BOOKING_STATUS } from '@scalivo/shared';
import { createAdminRouter } from '../src/admin/routes.js';
import { signToken } from '../src/auth/jwt.js';
import { uploadImage } from '../src/images/service.js';
import { AdminAction } from '../src/models/AdminAction.js';
import { AppointmentHolder } from '../src/models/AppointmentHolder.js';
import { Booking } from '../src/models/Booking.js';
import { Business } from '../src/models/Business.js';
import { Client } from '../src/models/Client.js';
import { ClientProfile } from '../src/models/ClientProfile.js';
import { Notification } from '../src/models/Notification.js';
import { Review } from '../src/models/Review.js';
import { Service } from '../src/models/Service.js';
import { StoredImage } from '../src/models/StoredImage.js';
import { MemoryObjectStore, useObjectStore } from '../src/storage/index.js';
import { infraReady } from './infra.js';

const ready = await infraReady({ replicaSet: true });
const DAY = 24 * 60 * 60 * 1000;

/** Tenant data from the admin panel: merging duplicate customers, and image takedowns. */
describe.skipIf(!ready)('admin: customers and images', () => {
  const stamp = Date.now();
  let server: ReturnType<express.Express['listen']>;
  let base: string;
  let businessId: string;
  let otherBusinessId: string;
  let admin: string;

  const call = async (path: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}) => {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${admin}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10_000),
    });
    const text = await res.text();
    return { status: res.status, json: (text ? JSON.parse(text) : {}) as Record<string, unknown> };
  };

  beforeAll(async () => {
    const [b, o] = await Business.create([
      { slug: `data-a-${stamp}`, name: 'Data A', category: 'salon' },
      { slug: `data-b-${stamp}`, name: 'Data B', category: 'salon' },
    ]);
    businessId = String(b!._id);
    otherBusinessId = String(o!._id);
    admin = signToken({ userId: 'admin-data-test', role: 'admin', businessIds: [] });

    const app = express();
    app.use('/admin', createAdminRouter());
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server?.close();
    useObjectStore(undefined);
    const ids = [businessId, otherBusinessId];
    await Promise.all(
      [AdminAction, Booking, Review, AppointmentHolder, Notification, ClientProfile, StoredImage, Service].map((Model) =>
        (Model as typeof Booking).deleteMany({ businessId: { $in: ids } }),
      ),
    );
    await Promise.all([
      Business.deleteMany({ _id: { $in: ids } }),
      Client.deleteMany({ displayName: new RegExp(`-${stamp}$`) }),
    ]);
    await mongoose.disconnect();
  });

  describe('merging duplicate customers', () => {
    let keepId: string;
    let dupeId: string;

    const booking = (clientId: string, over: Record<string, unknown> = {}) => ({
      businessId,
      clientId,
      staffId: 'staff-1',
      serviceId: 'service-1',
      startsAt: new Date(Date.now() - 10 * DAY),
      durationMinutes: 30,
      status: BOOKING_STATUS.COMPLETED,
      priceMinor: 5000,
      source: 'whatsapp',
      ...over,
    });

    const merge = (body: Record<string, unknown>) =>
      call(`/admin/businesses/${businessId}/clients/merge`, {
        method: 'POST',
        body: { reason: 'same person, two numbers', ...body },
      });

    beforeEach(async () => {
      await Promise.all(
        [Booking, Review, AppointmentHolder, Notification, ClientProfile, AdminAction].map((Model) =>
          (Model as typeof Booking).deleteMany({ businessId: { $in: [businessId, otherBusinessId] } }),
        ),
      );
      await Client.deleteMany({ displayName: new RegExp(`-${stamp}$`) });
      const [keep, dupe] = await Client.create([
        { phone: `92300${String(stamp).slice(-7)}`, displayName: `Zara-${stamp}` },
        { phone: `92301${String(stamp).slice(-7)}`, displayName: `Zara Ali-${stamp}` },
      ]);
      keepId = String(keep!._id);
      dupeId = String(dupe!._id);

      await ClientProfile.create([
        { businessId, clientId: keepId, notes: 'Prefers mornings' },
        {
          businessId,
          clientId: dupeId,
          notes: 'Allergic to latex',
          marketingOptOut: true,
          marketingOptOutAt: new Date(Date.now() - DAY),
        },
        { businessId: otherBusinessId, clientId: dupeId, notes: 'Their notes' },
      ]);
      await Booking.create([
        booking(keepId),
        booking(dupeId, { startsAt: new Date(Date.now() - 3 * DAY), priceMinor: 7000 }),
        booking(dupeId, { status: BOOKING_STATUS.NO_SHOW }),
        booking(dupeId, { businessId: otherBusinessId }),
      ]);
      await Review.create({ businessId, clientId: dupeId, authorName: 'Zara', rating: 5 });
      await AppointmentHolder.create({ businessId, clientId: dupeId, name: 'Daughter' });
      await Notification.create({
        businessId,
        clientId: dupeId,
        kind: 'reminder',
        dedupeKey: `merge-test-${stamp}-${Math.random()}`,
        scheduledFor: new Date(),
      });
    });

    it('moves everything to the kept customer and recomputes their profile', async () => {
      const res = await merge({ keepClientId: keepId, mergeClientId: dupeId });
      expect(res.status).toBe(200);
      expect(res.json.moved).toEqual({ bookings: 2, reviews: 1, holders: 1, notifications: 1, flowRuns: 0, loyaltyRedemptions: 0 });

      expect(await Booking.countDocuments({ businessId, clientId: keepId })).toBe(3);
      expect(await Booking.countDocuments({ businessId, clientId: dupeId })).toBe(0);
      expect(await Review.countDocuments({ businessId, clientId: keepId })).toBe(1);
      expect(await AppointmentHolder.countDocuments({ businessId, clientId: keepId })).toBe(1);
      expect(await Notification.countDocuments({ businessId, clientId: keepId })).toBe(1);

      expect(await ClientProfile.exists({ businessId, clientId: dupeId })).toBeNull();
      const profile = await ClientProfile.findOne({ businessId, clientId: keepId }).lean();
      expect(profile).toMatchObject({
        totalVisits: 2,
        noShows: 1,
        lifetimeSpendMinor: 12000,
        notes: 'Prefers mornings\n\nAllergic to latex',
        marketingOptOut: true,
      });

      const [action] = await AdminAction.find({ businessId, action: 'clients.merge' }).lean();
      expect(action).toMatchObject({ targetId: keepId, reason: 'same person, two numbers' });
      expect((action?.detail as { merged: string }).merged).toBe(dupeId);
    });

    it('leaves other businesses and the global client records alone', async () => {
      await merge({ keepClientId: keepId, mergeClientId: dupeId });
      expect(await ClientProfile.findOne({ businessId: otherBusinessId, clientId: dupeId }).lean()).toMatchObject({
        notes: 'Their notes',
      });
      expect(await Booking.countDocuments({ businessId: otherBusinessId, clientId: dupeId })).toBe(1);
      expect(await Client.exists({ _id: dupeId })).not.toBeNull();
    });

    it('refuses the same customer twice, and 404s one this business does not have', async () => {
      expect((await merge({ keepClientId: keepId, mergeClientId: keepId })).status).toBe(400);
      expect((await merge({ keepClientId: keepId, mergeClientId: 'nope' })).status).toBe(400);
      const stranger = String(new mongoose.Types.ObjectId());
      expect((await merge({ keepClientId: keepId, mergeClientId: stranger })).status).toBe(404);
      expect(await Booking.countDocuments({ businessId, clientId: dupeId })).toBe(2);
      expect(await AdminAction.countDocuments({ businessId })).toBe(0);
    });

    it('lists the business customers, searchable by name or phone digits', async () => {
      const all = await call(`/admin/businesses/${businessId}/clients`);
      expect(all.status).toBe(200);
      expect((all.json.clients as unknown[]).length).toBe(2);

      const byPhone = await call(`/admin/businesses/${businessId}/clients?q=${encodeURIComponent('+92 301')}`);
      expect(byPhone.json.clients).toEqual([expect.objectContaining({ clientId: dupeId, name: `Zara Ali-${stamp}` })]);

      const byName = await call(`/admin/businesses/${businessId}/clients?q=zara`);
      expect(byName.json.total).toBe(2);

      expect((await call(`/admin/businesses/${new mongoose.Types.ObjectId()}/clients`)).status).toBe(404);
    });
  });

  describe('image takedowns', () => {
    let store: MemoryObjectStore;
    const photo = (width: number, height: number) =>
      sharp({ create: { width, height, channels: 3, background: '#cc7755' } }).jpeg().toBuffer();

    const takedown = (imageId: string, id = businessId) =>
      call(`/admin/businesses/${id}/images/${imageId}/takedown`, { method: 'POST', body: { reason: 'reported: not their photo' } });

    beforeEach(async () => {
      store = new MemoryObjectStore();
      useObjectStore(store);
      await Promise.all([
        StoredImage.deleteMany({ businessId: { $in: [businessId, otherBusinessId] } }),
        AdminAction.deleteMany({ businessId }),
        Business.updateOne({ _id: businessId }, { $set: { 'profile.logoUrl': null, 'profile.gallery': [] } }),
      ]);
    });

    it('lists live images with their public URLs and owner', async () => {
      const service = await Service.create({ businessId, name: 'Facial', durationMinutes: 30, priceMinor: 1 });
      await uploadImage(store, { businessId, kind: 'service', targetId: String(service._id) }, await photo(800, 600));
      await uploadImage(store, { businessId, kind: 'gallery' }, await photo(800, 600), { alt: 'Chair' });

      const res = await call(`/admin/businesses/${businessId}/images`);
      expect(res.status).toBe(200);
      const images = res.json.images as { kind: string; url: string; targetName: string | null }[];
      expect(images.map((i) => i.kind).sort()).toEqual(['gallery', 'service']);
      expect(images.find((i) => i.kind === 'service')?.targetName).toBe('Facial');
      for (const image of images) expect(store.keyFromUrl(image.url)).not.toBeNull();
    });

    it('takes a gallery photo off the listing and deletes its files', async () => {
      const uploaded = await uploadImage(store, { businessId, kind: 'gallery' }, await photo(800, 600));
      expect(store.objects.size).toBeGreaterThan(0);

      expect((await takedown(uploaded.id)).status).toBe(204);
      expect((await Business.findById(businessId).lean())?.profile?.gallery).toEqual([]);
      expect(store.objects.size).toBe(0);
      expect((await StoredImage.findOne({ imageId: uploaded.id }).lean())?.status).toBe('deleted');
      expect(await AdminAction.countDocuments({ businessId, action: 'image.takedown', targetId: uploaded.id })).toBe(1);
      expect((await takedown(uploaded.id)).status).toBe(404);
    });

    it('clears a logo only while it still shows the image taken down', async () => {
      const first = await uploadImage(store, { businessId, kind: 'logo' }, await photo(400, 400));
      expect((await takedown(first.id)).status).toBe(204);
      expect((await Business.findById(businessId).lean())?.profile?.logoUrl).toBeNull();

      // A stale row for a logo since replaced must not clear the replacement.
      const old = await uploadImage(store, { businessId, kind: 'logo' }, await photo(400, 400));
      const current = await uploadImage(store, { businessId, kind: 'logo' }, await photo(400, 400));
      await StoredImage.updateOne({ imageId: old.id }, { $set: { status: 'active' } });
      expect((await takedown(old.id)).status).toBe(204);
      expect((await Business.findById(businessId).lean())?.profile?.logoUrl).toBe(current.url);
    });

    it('404s another business image or a malformed id, and 503s without storage', async () => {
      const theirs = await uploadImage(store, { businessId: otherBusinessId, kind: 'gallery' }, await photo(800, 600));
      expect((await takedown(theirs.id)).status).toBe(404);
      expect((await takedown('not-an-image-id')).status).toBe(404);
      expect((await StoredImage.findOne({ imageId: theirs.id }).lean())?.status).toBe('active');

      useObjectStore(null);
      expect((await call(`/admin/businesses/${businessId}/images`)).status).toBe(503);
      expect((await takedown(theirs.id, otherBusinessId)).status).toBe(503);
    });
  });
});
