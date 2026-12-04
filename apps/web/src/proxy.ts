import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { safeNext } from '@/lib/safe-next';

// R10: cookie-presence check only. The API validates the session on every request.
// A stale cookie is handled by the Axios 401 interceptor, which sends the user to
// /login?expired=1 so that this proxy clears the cookie instead of bouncing back to /.
// Note: if the API sets the cookie with COOKIE_DOMAIN, this host-only delete cannot
// remove it; logout through the API clears domain cookies (best effort here).
const SESSION_COOKIE = 'vp_session';

export function proxy(request: NextRequest) {
  const { pathname, search, searchParams } = request.nextUrl;
  const hasSession = request.cookies.has(SESSION_COOKIE);

  if (pathname === '/convite') return NextResponse.next();

  if (pathname === '/login') {
    if (hasSession && searchParams.get('expired') === '1') {
      const response = NextResponse.next();
      response.cookies.delete(SESSION_COOKIE);
      return response;
    }
    if (hasSession) {
      return NextResponse.redirect(new URL(safeNext(searchParams.get('next')), request.url));
    }
    return NextResponse.next();
  }

  if (!hasSession) {
    const url = new URL('/login', request.url);
    if (pathname !== '/') url.searchParams.set('next', safeNext(pathname + search));
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // Skip Next internals, API-less static assets and files with an extension.
  matcher: ['/((?!_next/static|_next/image|favicon\\.svg|.*\\..*).*)'],
};
