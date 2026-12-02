import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// R10: cookie-presence check only. The API validates the session on every request;
// a stale cookie is handled by the Axios 401 interceptor.
const SESSION_COOKIE = 'vp_session';

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const hasSession = request.cookies.has(SESSION_COOKIE);

  if (pathname === '/login') {
    if (hasSession) return NextResponse.redirect(new URL('/', request.url));
    return NextResponse.next();
  }

  if (!hasSession) {
    const url = new URL('/login', request.url);
    if (pathname !== '/') url.searchParams.set('next', pathname + search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Skip Next internals, API-less static assets and files with an extension.
  matcher: ['/((?!_next/static|_next/image|favicon\\.svg|.*\\..*).*)'],
};
