import { NextResponse, type NextRequest } from 'next/server';

/**
 * Two faces on two ports.
 *
 * The same build serves the staff system and the customer menu, and which one a
 * process is depends on CUSTOMER_ONLY: unset (or 0) means the system - the till,
 * the kitchen, the admin pages, the reports - and `1` means the customer site
 * only, on its own port. On the customer port a staff address is not a redirect
 * and not a login page: it is a 404, so there is nothing to find, nothing to
 * probe and nobody to phish. `SITE_MODE=customer` is still honoured for the
 * older deployments that used it.
 */
const CUSTOMER_PAGES = ['/shop', '/order', '/kiosk', '/pickup', '/c'];
const CUSTOMER_APIS = [
  '/api/customer',
  '/api/customers',
  '/api/public',
  '/api/menu',
  '/api/brand',
  '/api/branches',
  '/api/tables',
  '/api/events',
  '/api/display',
];
const STATIC = ['/_next', '/icons', '/favicon.ico', '/manifest.webmanifest', '/sw.js', '/robots.txt'];

function matches(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function isCustomerOnly(): boolean {
  return process.env.CUSTOMER_ONLY === '1' || process.env.SITE_MODE === 'customer';
}

/**
 * Which page somebody was on last, so the root can send them back to it.
 *
 * Only the path is kept, and the root re-checks the permission before using it:
 * a remembered page is a convenience, never an authorization.
 */
const REMEMBERED = 'cafe_last';

function shouldRemember(pathname: string): boolean {
  if (pathname === '/' || pathname.startsWith('/api/')) return false;
  return !['/login', '/setup', '/account/password'].includes(pathname);
}

export function middleware(request: NextRequest): NextResponse {
  if (!isCustomerOnly()) {
    const response = NextResponse.next();
    const { pathname } = request.nextUrl;
    if (shouldRemember(pathname)) {
      response.cookies.set(REMEMBERED, pathname, {
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
        sameSite: 'lax',
      });
    }
    return response;
  }

  const { pathname } = request.nextUrl;
  if (matches(pathname, STATIC)) return NextResponse.next();

  // The front door of the customer port is the menu, not the staff app's root.
  if (pathname === '/') return NextResponse.redirect(new URL('/shop', request.url));

  if (matches(pathname, CUSTOMER_PAGES)) return NextResponse.next();

  if (pathname.startsWith('/api/')) {
    if (matches(pathname, CUSTOMER_APIS)) return NextResponse.next();
    return NextResponse.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Not found.' } }, { status: 404 });
  }

  return new NextResponse('Not found', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
