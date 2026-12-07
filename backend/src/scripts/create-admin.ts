import mongoose from 'mongoose';
import { hashPassword } from '../auth/passwords.js';
import { env } from '../config/env.js';
import { User } from '../models/User.js';

/**
 * Creates a Scalivo admin, or resets an existing admin's password. There is no
 * way to sign up as an admin, on purpose: this script is the only door.
 *
 *   ADMIN_PASSWORD='…' npm run create-admin -- <email> [name]
 *
 * The password comes from the environment, not an argument, so it stays out of
 * shell history and the process list. An existing owner or staff account is
 * never turned into an admin: use a separate, named address per person.
 */
const MIN_PASSWORD = 12;

async function main() {
  const [email, ...nameParts] = process.argv.slice(2).filter((a) => a !== '--');
  const password = process.env.ADMIN_PASSWORD ?? '';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Usage: ADMIN_PASSWORD=… npm run create-admin -- <email> [name]');
  }
  if (password.length < MIN_PASSWORD) throw new Error(`ADMIN_PASSWORD must be at least ${MIN_PASSWORD} characters.`);

  await mongoose.connect(env.MONGO_URI);
  try {
    const existing = await User.findOne({ email: email.toLowerCase() }).select('role').lean();
    if (existing && existing.role !== 'admin') {
      throw new Error(`${email} is already a ${existing.role} account. Use a separate address for the admin.`);
    }
    const passwordHash = await hashPassword(password);
    const name = nameParts.join(' ') || null;
    await User.updateOne(
      { email: email.toLowerCase() },
      { $set: { passwordHash, role: 'admin', ...(name && { name }) }, $setOnInsert: { businessIds: [] } },
      { upsert: true },
    );
    console.log(`${existing ? 'Password reset for' : 'Created'} admin ${email.toLowerCase()}. Record who and when.`);
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
