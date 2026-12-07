import 'server-only';
import { redirect } from 'next/navigation';
import type { z } from 'zod';
import { config } from './config';
import { readSession } from './session';

/** A non-2xx answer from the API, with its field errors when it sent any. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

type Options = { method?: 'GET' | 'POST' | 'PUT'; body?: unknown; token?: string | null };

async function send(path: string, { method = 'GET', body, token }: Options): Promise<Response> {
  return fetch(new URL(path, config().SCALIVO_API_URL), {
    method,
    cache: 'no-store',
    headers: {
      Accept: 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
}

async function failure(res: Response): Promise<ApiError> {
  const body = (await res.json().catch(() => ({}))) as { error?: unknown; fields?: unknown };
  const message = typeof body.error === 'string' ? body.error : `Request failed (${res.status})`;
  const fields =
    body.fields && typeof body.fields === 'object' ? (body.fields as Record<string, string>) : {};
  return new ApiError(res.status, message, fields);
}

/**
 * Calls the admin API as the signed-in admin and validates the answer.
 *
 * No session, or one the API no longer accepts, goes to sign-in. A 404 is
 * passed through: the admin API answers 404 to anyone who is not an admin,
 * and the page decides what that means.
 */
export async function adminApi<T extends z.ZodTypeAny>(
  path: string,
  schema: T,
  options: Omit<Options, 'token'> = {},
): Promise<z.infer<T>> {
  const token = await readSession();
  if (!token) redirect('/login');
  const res = await send(path, { ...options, token });
  if (res.status === 401) redirect('/login?expired=1');
  if (!res.ok) throw await failure(res);
  return schema.parse(res.status === 204 ? null : await res.json());
}

/** Signs in against the public login route; no session involved. */
export async function login(email: string, password: string): Promise<{ token: string; role: string }> {
  const res = await send('/auth/login', { method: 'POST', body: { email, password } });
  if (!res.ok) throw await failure(res);
  return (await res.json()) as { token: string; role: string };
}
