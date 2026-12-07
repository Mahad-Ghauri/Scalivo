import type { Response, Router } from 'express';
import { SPECS } from '../images/process.js';
import { MAX_IMAGES_PER_BUSINESS, objectKey, takeDownImage } from '../images/service.js';
import { param } from '../http/params.js';
import { Business } from '../models/Business.js';
import { Service } from '../models/Service.js';
import { Staff } from '../models/Staff.js';
import { StoredImage } from '../models/StoredImage.js';
import { imageRemoved } from '../push/account-events.js';
import { pushToOwners } from '../push/fcm.js';
import { objectStore } from '../storage/index.js';
import { notFound, parse, reasonOnly, record, requireObjectId } from './support.js';

/** A business's live images, and taking one down (images/service.ts). */

const IMAGE_ID = /^[0-9a-f]{32}$/;

const unavailable = (res: Response) => res.status(503).json({ error: 'image storage is not configured' });

export function mountImageRoutes(router: Router): void {
  router.get('/businesses/:businessId/images', requireObjectId('businessId'), async (req, res) => {
    const store = objectStore();
    if (!store) return void unavailable(res);
    const businessId = param(req, 'businessId');
    if (!(await Business.exists({ _id: businessId }))) return void notFound(res);

    const rows = await StoredImage.find({ businessId, status: 'active' })
      .select('imageId kind targetId bytes createdAt')
      .sort({ createdAt: -1 })
      .limit(MAX_IMAGES_PER_BUSINESS)
      .lean();
    const targets = rows.flatMap((r) => (r.targetId ? [r.targetId] : []));
    const [services, staff] = await Promise.all([
      Service.find({ _id: { $in: targets }, businessId }).select('name').lean(),
      Staff.find({ _id: { $in: targets }, businessId }).select('name').lean(),
    ]);
    const names = new Map([...services, ...staff].map((t) => [String(t._id), t.name]));
    res.json({
      images: rows.map((r) => ({
        imageId: r.imageId,
        kind: r.kind,
        targetName: r.targetId ? (names.get(r.targetId) ?? null) : null,
        url: store.publicUrl(objectKey(businessId, r.kind, r.imageId, SPECS[r.kind].primary)),
        bytes: r.bytes,
        createdAt: r.createdAt,
      })),
    });
  });

  router.post('/businesses/:businessId/images/:imageId/takedown', requireObjectId('businessId'), async (req, res) => {
    const input = parse(reasonOnly, req.body, res);
    if (!input) return;
    const store = objectStore();
    if (!store) return void unavailable(res);
    const businessId = param(req, 'businessId');
    const imageId = param(req, 'imageId');
    if (!IMAGE_ID.test(imageId)) return void notFound(res);
    // Read before the takedown releases the row: the owner is told which photo went.
    const image = await StoredImage.findOne({ businessId, imageId, status: 'active' }).select('kind').lean();
    if (!image || !(await takeDownImage(store, businessId, imageId))) return void notFound(res);
    await record(res, { action: 'image.takedown', businessId, targetId: imageId, reason: input.reason });
    await pushToOwners(businessId, imageRemoved({ kind: image.kind, reason: input.reason }));
    res.status(204).end();
  });
}
