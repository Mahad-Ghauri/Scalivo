import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE } from './lib/session-cookie';

/**
 * A first, cheap gate: no session cookie, no panel. It is not the security
 * boundary (the API checks the admin role on every request); it just stops a
 * signed-out visitor from rendering a page only to be bounced by it.
 */
export function middleware(request: NextRequest) {
  const signedIn = request.cookies.has(SESSION_COOKIE);
  const onLogin = request.nextUrl.pathname === '/login';
  if (!signedIn && !onLogin) return NextResponse.redirect(new URL('/login', request.url));
  if (signedIn && onLogin) return NextResponse.redirect(new URL('/', request.url));
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/|favicon.ico|icon.svg).*)'],
};
