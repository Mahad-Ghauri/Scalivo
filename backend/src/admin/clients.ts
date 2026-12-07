import type { Router } from 'express';
import { z } from 'zod';
import { mergeClients } from '../crm/merge.js';
import { param } from '../http/params.js';
import { Business } from '../models/Business.js';
import { Client } from '../models/Client.js';
import { ClientProfile } from '../models/ClientProfile.js';
import { PAGE_SIZE, notFound, page, parse, reason, record, requireObjectId } from './support.js';

/** One business's customers, and merging two of them (crm/merge.ts). */

const clientQuery = z.object({ page, q: z.string().trim().max(100).optional() });

const clientId = z.string().regex(/^[0-9a-f]{24}$/i, 'Pick a customer');
const merge = z
  .object({ keepClientId: clientId, mergeClientId: clientId, reason })
  .strict()
  .refine((m) => m.keepClientId !== m.mergeClientId, {
    message: 'Pick two different customers',
    path: ['mergeClientId'],
  });

const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Client ids whose phone or name matches. Clients are global, so this is capped. */
async function matchingClientIds(q: string): Promise<string[]> {
  const digits = q.replace(/\D/g, '');
  const or: Record<string, unknown>[] = [{ displayName: new RegExp(escapeRegex(q), 'i') }];
  if (digits.length >= 4) or.push({ phone: new RegExp(escapeRegex(digits)) });
  const rows = await Client.find({ $or: or }).select('_id').limit(500).lean();
  return rows.map((c) => String(c._id));
}

export function mountClientRoutes(router: Router): void {
  router.get('/businesses/:businessId/clients', requireObjectId('businessId'), async (req, res) => {
    const query = parse(clientQuery, req.query, res);
    if (!query) return;
    const businessId = param(req, 'businessId');
    if (!(await Business.exists({ _id: businessId }))) return void notFound(res);

    const where: Record<string, unknown> = { businessId };
    if (query.q) where.clientId = { $in: await matchingClientIds(query.q) };
    const [profiles, total] = await Promise.all([
      ClientProfile.find(where)
        .select('clientId totalVisits lastBookingAt marketingOptOut createdAt')
        .sort({ lastBookingAt: -1, _id: 1 })
        .skip((query.page - 1) * PAGE_SIZE)
        .limit(PAGE_SIZE)
        .lean(),
      ClientProfile.countDocuments(where),
    ]);
    const clients = await Client.find({ _id: { $in: profiles.map((p) => p.clientId) } })
      .select('phone displayName')
      .lean();
    const byId = new Map(clients.map((c) => [String(c._id), c]));
    res.json({
      clients: profiles.map((p) => ({
        clientId: p.clientId,
        name: byId.get(p.clientId)?.displayName ?? null,
        phone: byId.get(p.clientId)?.phone ?? null,
        totalVisits: p.totalVisits,
        lastBookingAt: p.lastBookingAt ?? null,
        marketingOptOut: p.marketingOptOut,
        createdAt: p.createdAt,
      })),
      page: query.page,
      pageSize: PAGE_SIZE,
      total,
    });
  });

  router.post('/businesses/:businessId/clients/merge', requireObjectId('businessId'), async (req, res) => {
    const input = parse(merge, req.body, res);
    if (!input) return;
    const businessId = param(req, 'businessId');
    const moved = await mergeClients(businessId, input.keepClientId, input.mergeClientId);
    if (!moved) return void notFound(res);
    await record(res, {
      action: 'clients.merge',
      businessId,
      targetId: input.keepClientId,
      reason: input.reason,
      detail: { merged: input.mergeClientId, moved },
    });
    res.json({ moved });
  });
}
