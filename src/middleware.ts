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
// Every page a customer can be sent to by a printed code or a link: the menu, a
// table's order page, the short table address, the kiosk and pickup screens, the
// customer's own page, and the order status page the receipt's QR opens.
const CUSTOMER_PAGES = ['/shop', '/order', '/o', '/t', '/kiosk', '/pickup', '/c'];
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

/**
 * The policy every page is served under, with a nonce for this request.
 *
 * The nonce is what lets Next's own inline bootstrap scripts run while a
 * `'unsafe-inline'` policy would not: the browser only runs a script whose nonce
 * matches the header, so an injected one has nothing to present. Next reads the
 * nonce from the request's policy header and stamps it on the scripts it emits.
 *
 * `connect-src 'self'` is deliberate: the screens talk only to this origin, and
 * the customer site is a separate deployment of the same build.
 */
function contentSecurityPolicy(nonce: string): string {
  const dev = process.env.NODE_ENV !== 'production';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "object-src 'none'",
  ].join('; ');
}

/** The request headers Next reads when it stamps the nonce onto its scripts. */
function nextWithNonce(request: NextRequest): NextResponse {
  // btoa, not Buffer: middleware runs on the edge runtime.
  const nonce = btoa(crypto.randomUUID());
  const policy = contentSecurityPolicy(nonce);
  const headers = new Headers(request.headers);
  headers.set('x-nonce', nonce);
  headers.set('content-security-policy', policy);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('content-security-policy', policy);
  return response;
}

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
    const response = nextWithNonce(request);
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

  if (matches(pathname, CUSTOMER_PAGES)) return nextWithNonce(request);

  if (pathname.startsWith('/api/')) {
    if (matches(pathname, CUSTOMER_APIS)) return nextWithNonce(request);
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
