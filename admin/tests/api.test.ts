import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const session = vi.hoisted(() => ({ token: 'admin-token' as string | null }));
vi.mock('@/lib/session', () => ({ readSession: async () => session.token }));
vi.mock('next/navigation', () => ({
  redirect: (url: string) => {
    throw new Error(`REDIRECT ${url}`);
  },
}));

const { ApiError, adminApi, login } = await import('@/lib/api');

function respond(status: number, body?: unknown) {
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(
    new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
  );
}

describe('adminApi', () => {
  beforeEach(() => {
    session.token = 'admin-token';
  });

  it('sends the session token to the configured API and validates the answer', async () => {
    const fetch = respond(200, { total: 3 });
    const result = await adminApi('/admin/overview', z.object({ total: z.number() }));
    expect(result).toEqual({ total: 3 });
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe('http://api.test/admin/overview');
    expect((init!.headers as Record<string, string>).Authorization).toBe('Bearer admin-token');
    expect(init!.cache).toBe('no-store');
  });

  it('sends a JSON body on writes', async () => {
    const fetch = respond(204);
    await adminApi('/admin/x', z.null(), { method: 'PUT', body: { a: 1 } });
    const init = fetch.mock.calls[0]![1]!;
    expect(init.method).toBe('PUT');
    expect(init.body).toBe('{"a":1}');
  });

  it('goes to sign-in without a session, before calling the API', async () => {
    session.token = null;
    const fetch = respond(200, {});
    await expect(adminApi('/admin/overview', z.object({}))).rejects.toThrow('REDIRECT /login');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('goes to sign-in when the API rejects the session', async () => {
    respond(401, { error: 'invalid token' });
    await expect(adminApi('/admin/overview', z.object({}))).rejects.toThrow('REDIRECT /login?expired=1');
  });

  it('raises the API error with its field messages', async () => {
    respond(400, { error: 'invalid request', fields: { reason: 'Say why' } });
    const error = await adminApi('/admin/x', z.object({})).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 400, message: 'invalid request', fields: { reason: 'Say why' } });
  });

  it('refuses an answer in an unexpected shape', async () => {
    respond(200, { total: 'three' });
    await expect(adminApi('/admin/overview', z.object({ total: z.number() }))).rejects.toThrow();
  });
});

describe('login', () => {
  it('posts credentials without a token', async () => {
    const fetch = respond(200, { token: 't', role: 'admin' });
    await expect(login('a@b.test', 'pw')).resolves.toEqual({ token: 't', role: 'admin' });
    const init = fetch.mock.calls[0]![1]!;
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });
});
