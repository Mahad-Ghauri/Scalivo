import type { Request } from 'express';
import { describe, expect, it } from 'vitest';
import { clientIp } from '../src/http/guards.js';

/**
 * Security audit F2 (docs/SECURITY_AUDIT_2026-12-05.md): the web app calls this
 * API from its own server, so every visitor shared one per-IP bucket. The web
 * server now forwards the visitor's address, and the API must honour it ONLY
 * with the shared secret, or any browser could pick its own rate-limit key.
 */

const SECRET = 'a'.repeat(64);

function request(ip: string, headers: Record<string, string>): Request {
  const lower = Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  return { ip, get: (name: string) => lower[name.toLowerCase()] } as unknown as Request;
}

describe('clientIp', () => {
  it('uses the forwarded address when the secret matches', () => {
    const req = request('10.0.0.5', { 'X-Scalivo-Internal': SECRET, 'X-Scalivo-Client-IP': '203.0.113.7' });
    expect(clientIp(req, SECRET)).toBe('203.0.113.7');
  });

  it('accepts IPv6 addresses', () => {
    const req = request('10.0.0.5', { 'X-Scalivo-Internal': SECRET, 'X-Scalivo-Client-IP': '2001:db8::1' });
    expect(clientIp(req, SECRET)).toBe('2001:db8::1');
  });

  it('ignores the forwarded address without the secret', () => {
    const req = request('198.51.100.9', { 'X-Scalivo-Client-IP': '203.0.113.7' });
    expect(clientIp(req, SECRET)).toBe('198.51.100.9');
  });

  it('ignores the forwarded address with a wrong secret', () => {
    const req = request('198.51.100.9', { 'X-Scalivo-Internal': 'b'.repeat(64), 'X-Scalivo-Client-IP': '203.0.113.7' });
    expect(clientIp(req, SECRET)).toBe('198.51.100.9');
  });

  it('ignores a secret of a different length without throwing', () => {
    const req = request('198.51.100.9', { 'X-Scalivo-Internal': 'short', 'X-Scalivo-Client-IP': '203.0.113.7' });
    expect(clientIp(req, SECRET)).toBe('198.51.100.9');
  });

  it('refuses a forwarded value that is not an IP address', () => {
    const req = request('10.0.0.5', { 'X-Scalivo-Internal': SECRET, 'X-Scalivo-Client-IP': 'anything:I:like' });
    expect(clientIp(req, SECRET)).toBe('10.0.0.5');
  });

  it('is off when no secret is configured', () => {
    const req = request('10.0.0.5', { 'X-Scalivo-Internal': SECRET, 'X-Scalivo-Client-IP': '203.0.113.7' });
    expect(clientIp(req, undefined)).toBe('10.0.0.5');
  });
});
