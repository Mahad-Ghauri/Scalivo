import type { NextFunction, Request, Response } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { getAuth } from '../auth/middleware.js';
import { fieldErrors, param } from '../http/params.js';
import { logger } from '../lib/logger.js';
import { AdminAction } from '../models/AdminAction.js';

/** What every admin route shares. */

export const PAGE_SIZE = 25;
export const DAY_MS = 24 * 60 * 60 * 1000;

export const reason = z.string().trim().min(3, 'Say why, in a few words').max(500);
export const reasonOnly = z.object({ reason }).strict();
export const page = z.coerce.number().int().min(1).max(10_000).default(1);
export const objectId = (value: string) => mongoose.isValidObjectId(value);

export function requireAdmin(_req: Request, res: Response, next: NextFunction): void {
  if (getAuth(res).role !== 'admin') {
    res.status(404).json({ error: 'not found' });
    return;
  }
  next();
}

/** 404 on a malformed id before any query runs. */
export function requireObjectId(...names: string[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!names.every((name) => objectId(param(req, name)))) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    next();
  };
}

export function parse<T extends z.ZodTypeAny>(schema: T, input: unknown, res: Response): z.infer<T> | null {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  res.status(400).json({ error: 'invalid request', fields: fieldErrors(parsed.error) });
  return null;
}

export const notFound = (res: Response) => res.status(404).json({ error: 'not found' });

export async function record(
  res: Response,
  entry: { action: string; reason: string; businessId?: string; targetId?: string; detail?: unknown },
): Promise<void> {
  const adminId = getAuth(res).userId;
  await AdminAction.create({ adminId, ...entry });
  logger.info({ adminId, action: entry.action, businessId: entry.businessId }, 'admin action');
}
