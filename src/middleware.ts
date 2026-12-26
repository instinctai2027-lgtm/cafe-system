import { NextResponse, type NextRequest } from 'next/server';

/**
 * One codebase, two public faces.
 *
 * The system (till, kitchen, admin, reports) and the customer site (menu, order,
 * follow-up) are the same application deployed twice. On the customer deployment
 * `SITE_MODE` is `customer`, and everything that belongs to staff - the till, the
 * kitchen screen, the admin pages, the internal APIs - is refused there. A
 * customer domain that quietly serves a login page for staff is a door nobody
 * needs, so the block lives here, before any page is rendered.
 */
const CUSTOMER_PAGES = ['/shop', '/order', '/c'];
const CUSTOMER_APIS = [
  '/api/customer',
  '/api/customers',
  '/api/public',
  '/api/orders',
  '/api/tables',
  '/api/events',
  '/api/menu',
  '/api/auth',
  '/api/brand',
  '/api/branches',
  '/api/display',
];
const STATIC = ['/_next', '/icons', '/favicon.ico', '/manifest.webmanifest', '/sw.js', '/robots.txt'];

function matches(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function middleware(request: NextRequest): NextResponse {
  if (process.env.SITE_MODE !== 'customer') return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (matches(pathname, CUSTOMER_PAGES) || matches(pathname, STATIC)) return NextResponse.next();

  if (pathname.startsWith('/api/')) {
    if (matches(pathname, CUSTOMER_APIS)) return NextResponse.next();
    return NextResponse.json({ ok: false, error: { code: 'NOT_FOUND', message: 'Not found.' } }, { status: 404 });
  }

  return NextResponse.redirect(new URL('/shop', request.url));
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
