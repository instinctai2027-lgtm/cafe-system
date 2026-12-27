# Phase Fourteen - what the screens do when the database is gone

The retry wrapper made reads retryable, but a dead connection could still surface as a raw 500:
the session lookup runs before any service-level retry, and an unknown error was mapped to
`INTERNAL`.

## What changed
- `toAppError` now recognises a transient connection failure anywhere in the request - including
  the session lookup - and maps it to `DATABASE_UNAVAILABLE` (503, `retryable: true`).
- `isTransientDbError` walks the error's `cause` chain up to four levels, because Drizzle wraps
  the driver error and the real `ECONNREFUSED`/`08006` code lives on the cause.
- New `src/app/error.tsx` and `src/app/not-found.tsx`: a failed screen shows plain copy in the
  user's language, a retry that re-runs the server component, a link home, and the error digest
  so a report can be matched to the server log. A wrong URL gets a plain "nothing here" page
  instead of the framework default.

## Evidence, with the database actually stopped
- API: `GET /api/orders` while Postgres is down returns 503
  `{"code":"DATABASE_UNAVAILABLE","message":"The database did not answer in time. Try again in
  a moment.","retryable":true}`. With Postgres restarted, the same request returns 200.
- Screen: the waiter page renders the Arabic boundary - title, the "nothing was lost" line, retry
  and home buttons, and the reference number (`screens/ar-error-boundary.png`).
- The login page still renders while the database is down, because it does not read the session.
- A wrong URL returns 404 with the friendly page.
- One new unit assertion covers the wrapped-cause case.

## Test state
`npx tsc --noEmit` clean, `npx vitest run` 94/94 across 20 files, `npx next build` clean.
