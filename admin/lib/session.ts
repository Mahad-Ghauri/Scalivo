import 'server-only';
import { cookies } from 'next/headers';
import { SESSION_COOKIE } from './session-cookie';

/**
 * The admin's API token lives in an httpOnly cookie: page scripts cannot read
 * it, and it only ever travels from the Next server to the API.
 *
 * Eight hours, not the token's own seven days: an admin session should end
 * with the working day.
 */
const MAX_AGE_SECONDS = 8 * 60 * 60;

export async function readSession(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

export async function startSession(token: string): Promise<void> {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: MAX_AGE_SECONDS,
  });
}

export async function endSession(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
}
