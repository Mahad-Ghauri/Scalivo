import crypto from 'node:crypto';
import type { Router } from 'express';
import { z } from 'zod';
import { getAuth } from '../auth/middleware.js';
import { RESET_LINK_MS, SETUP_LINK_MS, hashPassword, issuePasswordLink } from '../auth/passwords.js';
import { forgetSession } from '../auth/sessions.js';
import { param } from '../http/params.js';
import { Business } from '../models/Business.js';
import { User } from '../models/User.js';
import { accessRemoved } from '../push/account-events.js';
import { pushToOwners } from '../push/fcm.js';
import { notFound, parse, reason, reasonOnly, record, requireObjectId } from './support.js';

/**
 * Owner accounts (admin §8): one-time password links, deactivation, and
 * ownership transfer. Each one ends the affected sessions through
 * `tokenVersion` (auth/sessions.ts). The admin never sees or sets a password.
 */

const accessChange = z.object({ disabled: z.boolean(), reason }).strict();

const transfer = z
  .object({
    email: z.string().trim().toLowerCase().email(),
    /** Only used when the email has no account yet. */
    name: z.string().trim().min(1).max(100).optional(),
    reason,
  })
  .strict();

export async function ownerRows(businessId: string) {
  const owners = await User.find({ role: 'owner', businessIds: businessId })
    .select('email name disabled createdAt')
    .sort({ createdAt: 1 })
    .lean();
  return owners.map((o) => ({
    id: String(o._id),
    email: o.email,
    name: o.name ?? null,
    disabled: o.disabled ?? null,
    createdAt: o.createdAt,
  }));
}

/** An owner of this business, or null. */
const ownerOf = (businessId: string, userId: string) =>
  User.findOne({ _id: userId, role: 'owner', businessIds: businessId }).select('email disabled').lean();

export function mountOwnerRoutes(router: Router): void {
  const ids = requireObjectId('businessId', 'userId');

  /** A one-hour link the admin sends to the owner's verified WhatsApp. Shown once. */
  router.post('/businesses/:businessId/owners/:userId/password-link', ids, async (req, res) => {
    const input = parse(reasonOnly, req.body, res);
    if (!input) return;
    const businessId = param(req, 'businessId');
    const userId = param(req, 'userId');
    if (!(await ownerOf(businessId, userId))) return void notFound(res);

    const link = await issuePasswordLink(userId, getAuth(res).userId, RESET_LINK_MS);
    await record(res, { action: 'owner.password_link', businessId, targetId: userId, reason: input.reason });
    res.status(201).json(link);
  });

  /**
   * For abuse, fraud or a written request from the owner. Never for
   * non-payment: that is handled by the plan, not by locking people out.
   */
  router.put('/businesses/:businessId/owners/:userId/access', ids, async (req, res) => {
    const input = parse(accessChange, req.body, res);
    if (!input) return;
    const businessId = param(req, 'businessId');
    const userId = param(req, 'userId');
    if (!(await ownerOf(businessId, userId))) return void notFound(res);

    await User.updateOne(
      { _id: userId },
      input.disabled
        ? // Device tokens too, so a disabled account stops receiving pushes.
          { $set: { disabled: { at: new Date(), reason: input.reason }, fcmTokens: [] }, $inc: { tokenVersion: 1 } }
        : { $set: { disabled: null } },
    );
    forgetSession(userId);
    await record(res, {
      action: input.disabled ? 'owner.disable' : 'owner.enable',
      businessId,
      targetId: userId,
      reason: input.reason,
    });
    res.status(204).end();
  });

  /**
   * Hands the business to another owner account, creating one when the email
   * is new; a new account gets a 72-hour link to set its password. Previous
   * owners lose the business and are signed out everywhere (they may own
   * other businesses; logging in again restores those). The new owner is
   * signed out too, so their next login carries the business.
   */
  router.post('/businesses/:businessId/owner', requireObjectId('businessId'), async (req, res) => {
    const input = parse(transfer, req.body, res);
    if (!input) return;
    const businessId = param(req, 'businessId');
    const business = await Business.findById(businessId).select('name').lean();
    if (!business) return void notFound(res);

    const refuse = (message: string) => res.status(409).json({ error: message, fields: { email: message } });
    const existing = await User.findOne({ email: input.email }).select('role businessIds disabled').lean();
    if (existing && existing.role !== 'owner') return void refuse('That email belongs to a staff or admin account');
    if (existing?.disabled) return void refuse('That account is disabled');
    if (existing?.businessIds.includes(businessId)) return void refuse('That account already owns this business');

    // Before anything changes: right now this business's owners are exactly the
    // people losing it. Once the new owner is added a push would reach them too,
    // and once the old ones are removed nothing would reach them at all.
    await pushToOwners(businessId, accessRemoved({ businessName: business.name }));

    let newOwnerId: string;
    let setupLink: { url: string; expiresAt: Date } | null = null;
    if (existing) {
      newOwnerId = String(existing._id);
      await User.updateOne({ _id: existing._id }, { $addToSet: { businessIds: businessId }, $inc: { tokenVersion: 1 } });
    } else {
      try {
        const created = await User.create({
          email: input.email,
          name: input.name ?? null,
          role: 'owner',
          businessIds: [businessId],
          // Unusable until the new owner sets one through the link.
          passwordHash: await hashPassword(crypto.randomBytes(32).toString('base64url')),
        });
        newOwnerId = String(created._id);
      } catch (err) {
        if ((err as { code?: number }).code === 11000) return void refuse('That email was just registered; try again');
        throw err;
      }
      setupLink = await issuePasswordLink(newOwnerId, getAuth(res).userId, SETUP_LINK_MS);
    }
    forgetSession(newOwnerId);

    const previous = await User.find({ role: 'owner', businessIds: businessId, _id: { $ne: newOwnerId } })
      .select('email')
      .lean();
    if (previous.length) {
      await User.updateMany(
        { _id: { $in: previous.map((p) => p._id) } },
        { $pull: { businessIds: businessId }, $inc: { tokenVersion: 1 } },
      );
      for (const p of previous) forgetSession(String(p._id));
    }

    await record(res, {
      action: 'owner.transfer',
      businessId,
      targetId: newOwnerId,
      reason: input.reason,
      detail: { from: previous.map((p) => p.email), to: input.email, newAccount: setupLink !== null },
    });
    res.status(201).json({ owners: await ownerRows(businessId), setupLink });
  });
}
