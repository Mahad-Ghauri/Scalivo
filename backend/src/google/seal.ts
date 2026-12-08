import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

/**
 * Refresh tokens are stored encrypted: a database dump alone must not hand out
 * write access to every owner's Google Calendar.
 *
 * AES-256-GCM with a key derived (HKDF) from JWT_SECRET under its own label, so
 * no new secret has to be provisioned. Rotating JWT_SECRET therefore makes the
 * stored tokens unreadable; `open` returns null and the connection is marked
 * "reconnect", which is the honest outcome.
 */
const VERSION = 'v1';

function key(): Buffer {
  return Buffer.from(
    hkdfSync('sha256', env.JWT_SECRET, 'scalivo', 'google-calendar/refresh-token', 32),
  );
}

export function seal(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString('base64url'), tag.toString('base64url'), body.toString('base64url')].join('.');
}

export function open(sealed: string): string | null {
  const [version, iv, tag, body] = sealed.split('.');
  if (version !== VERSION || !iv || !tag || body === undefined) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
