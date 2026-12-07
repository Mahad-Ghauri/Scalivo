import mongoose from 'mongoose';
import { BOOKING_STATUS, FOLLOW_UP_STATUS } from '@scalivo/shared';
import { env } from '../config/env.js';
import { Booking } from '../models/Booking.js';
import { Business } from '../models/Business.js';
import { Client } from '../models/Client.js';
import { Service } from '../models/Service.js';
import { Staff } from '../models/Staff.js';
import { SlotOccupancy } from '../models/SlotOccupancy.js';
import { User } from '../models/User.js';
import { recomputeProfile } from '../crm/profile.js';
import { hashPassword } from '../auth/passwords.js';
import { seedPhone } from '../messaging/test-numbers.js';
import { occupiedSlots } from '../lib/time.js';

/**
 * Fills TODAY for the Web Preview Salon, so the owner app's Today screen has
 * something to show: finished and missed visits earlier, a client due in about
 * 40 minutes, one booking waiting to be confirmed, and an hour-plus gap.
 *
 * Times are placed around the moment it runs, so run it again on another day
 * (or later the same day) to get a fresh "next up".
 *
 * Adds to the business rather than replacing it: existing services, staff and
 * bookings stay. Re-runnable: it removes only the bookings it created itself
 * (its own seed clients, today) before adding new ones.
 *
 *   npm run seed:preview -- [--password=<new local password for the owner>]
 */

const SLUG = 'web-preview-salon';
const PHONE_BASE = 5000; // well away from the Skinare seed's 1000+ range

const SERVICES = [
  { name: 'Hydrafacial', durationMinutes: 30, priceMinor: 150_000 },
  { name: 'Haircut & blow-dry', durationMinutes: 45, priceMinor: 250_000 },
  { name: 'Gel manicure', durationMinutes: 30, priceMinor: 180_000 },
  { name: 'Keratin treatment', durationMinutes: 90, priceMinor: 900_000 },
  { name: 'Bridal makeup trial', durationMinutes: 60, priceMinor: 600_000 },
];

const CLIENTS = ['Fatima Khan', 'Zara Ali', 'Hira Ahmed', 'Maham Raza', 'Nida Shah', 'Sana Malik', 'Amna Qureshi'];

/** Minutes from now, snapped to the 15-minute booking grid. */
const fromNow = (minutes: number) => {
  const t = new Date(Date.now() + minutes * 60_000);
  t.setUTCSeconds(0, 0);
  t.setUTCMinutes(Math.round(t.getUTCMinutes() / 15) * 15);
  return t;
};

async function seed() {
  const local = /localhost|127\.0\.0\.1|mongo:/.test(env.MONGO_URI);
  if (!local && !process.argv.includes('--force')) {
    throw new Error('Refusing to seed a non-local database. Pass --force if you really mean it.');
  }
  await mongoose.connect(env.MONGO_URI);

  const business = await Business.findOne({ slug: SLUG });
  if (!business) throw new Error(`No business with slug "${SLUG}" in this database.`);
  const businessId = String(business._id);

  // Services: reuse by name, add what is missing.
  const services = await Promise.all(
    SERVICES.map((s, i) =>
      Service.findOneAndUpdate(
        { businessId, name: s.name },
        { $setOnInsert: { businessId, ...s, displayOrder: 10 + i, active: true } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ).orFail(),
    ),
  );
  const serviceIds = services.map((s) => String(s._id));
  const byName = (name: string) => services.find((s) => s.name === name)!;

  // Staff: the existing Mahad plus Areeba, both able to do everything.
  const hours = [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, opensAt: '08:00', closesAt: '23:59', breaks: [] }));
  const staff = [];
  for (const name of ['Mahad', 'Areeba']) {
    staff.push(
      await Staff.findOneAndUpdate(
        { businessId, name },
        { $set: { active: true, workingHours: hours }, $addToSet: { serviceIds: { $each: serviceIds } }, $setOnInsert: { businessId, name } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ),
    );
  }
  const [mahad, areeba] = staff.map((s) => String(s!._id)) as [string, string];

  // Clients with test-prefix numbers, so nothing can ever message a real person.
  const clients = [];
  for (const [i, displayName] of CLIENTS.entries()) {
    const phone = seedPhone(PHONE_BASE + i);
    clients.push(
      await Client.findOneAndUpdate(
        { phone },
        { $setOnInsert: { phone, lids: [], displayName } },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      ),
    );
  }
  const clientIds = clients.map((c) => String(c!._id));

  // Clear what an earlier run left today, and only that.
  const dayStart = fromNow(-24 * 60);
  const dayEnd = fromNow(24 * 60);
  const old = await Booking.find({ businessId, clientId: { $in: clientIds }, startsAt: { $gte: dayStart, $lte: dayEnd } }).select('_id');
  await SlotOccupancy.deleteMany({ businessId, bookingId: { $in: old.map((b) => String(b._id)) } });
  await Booking.deleteMany({ _id: { $in: old.map((b) => b._id) } });

  const next = fromNow(40);
  const plan = [
    { at: fromNow(-330), staff: mahad, client: 5, service: 'Hydrafacial', status: BOOKING_STATUS.COMPLETED, source: 'whatsapp' },
    { at: fromNow(-270), staff: areeba, client: 2, service: 'Haircut & blow-dry', status: BOOKING_STATUS.COMPLETED, source: 'owner' },
    { at: fromNow(-180), staff: mahad, client: 6, service: 'Gel manicure', status: BOOKING_STATUS.NO_SHOW, source: 'web' },
    { at: fromNow(-120), staff: areeba, client: 3, service: 'Bridal makeup trial', status: BOOKING_STATUS.COMPLETED, source: 'whatsapp' },
    { at: next, staff: mahad, client: 0, service: 'Hydrafacial', status: BOOKING_STATUS.CONFIRMED, source: 'web' },
    { at: new Date(next.getTime() + 15 * 60_000), staff: areeba, client: 4, service: 'Gel manicure', status: BOOKING_STATUS.CONFIRMED, source: 'whatsapp' },
    // Then a gap of well over an hour, then one waiting for the owner.
    { at: new Date(next.getTime() + 135 * 60_000), staff: areeba, client: 1, service: 'Keratin treatment', status: BOOKING_STATUS.PENDING, source: 'whatsapp' },
    { at: new Date(next.getTime() + 150 * 60_000), staff: mahad, client: 5, service: 'Haircut & blow-dry', status: BOOKING_STATUS.CONFIRMED, source: 'owner' },
  ];

  const created = [];
  for (const p of plan) {
    const service = byName(p.service);
    created.push(
      await Booking.create({
        businessId,
        staffId: p.staff,
        clientId: clientIds[p.client],
        serviceId: String(service._id),
        startsAt: p.at,
        durationMinutes: service.durationMinutes,
        status: p.status,
        priceMinor: service.priceMinor,
        source: p.source,
      }),
    );
  }

  // Past visits with an open follow-up, so the Clients tab's "Due back" strip
  // has people in it: one overdue, one due today, one later this week. Marked
  // already offered and nudged, so the follow-up job has nothing to send.
  const followUpNote = 'Preview follow-up';
  await Booking.deleteMany({ businessId, clientId: { $in: clientIds }, 'followUp.note': followUpNote });
  const day = 24 * 60;
  for (const f of [
    { client: 1, service: 'Hydrafacial', visitDaysAgo: 30, dueInDays: -2 },
    { client: 3, service: 'Keratin treatment', visitDaysAgo: 42, dueInDays: 0 },
    { client: 6, service: 'Gel manicure', visitDaysAgo: 18, dueInDays: 3 },
  ]) {
    const service = byName(f.service);
    await Booking.create({
      businessId,
      staffId: areeba,
      clientId: clientIds[f.client],
      serviceId: String(service._id),
      startsAt: fromNow(-f.visitDaysAgo * day),
      durationMinutes: service.durationMinutes,
      status: BOOKING_STATUS.COMPLETED,
      priceMinor: service.priceMinor,
      source: 'whatsapp',
      followUp: {
        dueAt: fromNow(f.dueInDays * day),
        serviceId: String(service._id),
        note: followUpNote,
        status: FOLLOW_UP_STATUS.NUDGED,
        setAt: fromNow(-f.visitDaysAgo * day),
        offeredAt: fromNow(-day),
        nudgedAt: fromNow(-60),
      },
    });
  }

  // Hold the grid for what is still to come, as a real booking would.
  const live = created.filter((b) => b.startsAt > new Date() && [BOOKING_STATUS.CONFIRMED, BOOKING_STATUS.PENDING].includes(b.status as never));
  await SlotOccupancy.insertMany(
    live.flatMap((b) =>
      occupiedSlots(b.startsAt, b.durationMinutes, business.slotIncrementMinutes).map((slotStart) => ({
        businessId, staffId: b.staffId, slotStart, bookingId: String(b._id),
      })),
    ),
    { ordered: false },
  ).catch(() => undefined);

  for (const id of new Set(created.map((b) => b.clientId))) await recomputeProfile(businessId, id);

  const password = process.argv.find((a) => a.startsWith('--password='))?.slice('--password='.length);
  const owner = await User.findOne({ businessIds: businessId, role: 'owner' });
  if (password && owner) {
    owner.passwordHash = await hashPassword(password);
    await owner.save();
  }

  console.log(`
  business  ${business.name} (${businessId})
  owner     ${owner?.email ?? 'none found'}${password ? '  (password updated)' : ''}
  services  ${services.length}   staff  ${staff.length}   clients  ${clients.length}
  today     ${created.length} bookings, next at ${next.toISOString()}
  `);
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
