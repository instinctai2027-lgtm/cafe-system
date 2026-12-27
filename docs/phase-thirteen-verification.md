# Phase Thirteen - cross-site request guard

The session cookie is `HttpOnly`, `SameSite=Lax` and `Secure` in production, and every API
mutation is a JSON request, so a cross-site form post cannot carry the cookie and a cross-site
JSON fetch needs a CORS preflight the app never grants. That is already most of the defence;
this phase adds the explicit check so the property does not depend on those two facts staying
true.

## What was added
- `assertSameOrigin` in `src/server/http/api.ts`, called by the shared `route()` wrapper for
  every request that is not GET, HEAD or OPTIONS.
- A mutating request whose `Origin` header names a different host is refused with `FORBIDDEN`
  before the handler runs. Requests without an `Origin` header - curl, a native client, a
  service worker - are allowed, because rejecting them would break the documented API for no
  security gain.
- An `Origin` that is not a URL is refused rather than ignored.

## Evidence
- `tests/unit/origin-guard.test.ts` (5 tests): same-origin allowed, foreign origin refused,
  reads never blocked, missing Origin allowed, malformed Origin refused.
- Live against the running build: a PATCH with `Origin: http://127.0.0.1:3100` returned 200;
  the same PATCH with `Origin: https://evil.example` returned 403 with "That request came from
  another site."
- The full smoke script still passes end to end, since it sends no Origin header.
- `npx tsc --noEmit` clean, `npx vitest run` 94/94 across 20 files, `npx next build` clean.
