import 'server-only';
import { headers } from 'next/headers';

/**
 * Headers that let the backend rate-limit the visitor, not this server.
 *
 * Every server-side call to the API comes from this machine's address, so the
 * backend's per-IP limits would otherwise put every visitor in one bucket. We
 * forward the visitor's address with a shared secret; the backend trusts it only
 * when the secret matches (backend/src/http/guards.ts, clientIp).
 *
 * The address is the first `X-Forwarded-For` entry, which is the client only when
 * the host in front of Next.js overwrites that header rather than appending to
 * whatever the browser sent (Vercel does; check the host before relying on it).
 * Set CLIENT_IP_HEADER to read a platform-specific header instead, e.g.
 * `cf-connecting-ip` or `x-real-ip`.
 *
 * Returns nothing when the secret is unset or there is no address, so the backend
 * falls back to the connection address, as it did before. Reading request headers
 * makes the caller render per request, so this belongs only on uncached calls.
 */
export async function clientIpHeaders(): Promise<Record<string, string>> {
  const secret = process.env.WEB_INTERNAL_SECRET;
  if (!secret) return {};

  let incoming: Headers;
  try {
    incoming = await headers();
  } catch {
    return {}; // outside a request (build time, scripts)
  }

  const name = process.env.CLIENT_IP_HEADER?.toLowerCase() || 'x-forwarded-for';
  const ip = incoming.get(name)?.split(',')[0]?.trim();
  if (!ip) return {};

  return { 'X-Scalivo-Internal': secret, 'X-Scalivo-Client-IP': ip.slice(0, 64) };
}
