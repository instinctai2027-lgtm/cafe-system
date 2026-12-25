# Phase Eleven - read retries and menu images

## Transient database failures on reads
- `src/db/retry.ts`: `withReadRetry` retries a read up to 3 times with exponential backoff
  (150 ms base, 2 s ceiling) and **full jitter**, so a branch's tablets reconnecting together
  do not sync up into a thundering herd.
- `isTransientDbError` recognises the connection-class SQLSTATEs (08000, 08001, 08003, 08004,
  08006, 08007, 53300, 57P01, 57P02, 57P03), the Node socket errors (ECONNRESET, ECONNREFUSED,
  ETIMEDOUT, EPIPE, ENOTFOUND, EAI_AGAIN) and the common driver messages.
- When retries are exhausted the caller gets a new `DATABASE_UNAVAILABLE` error: HTTP 503,
  `retryable: true`, message "The database did not answer in time. Try again in a moment."
  The polling screens already back off on failures, and the waiter sees a retryable message
  instead of a 500.
- A non-transient error is never retried: it is thrown on the first attempt, unchanged.
- Wrapped read entry points: menu, order list, branch list, branch report, inventory list,
  audit log, tables, the open shift and the people directory. Writes are untouched.
  Writes are untouched: retrying a write is how one tap becomes two orders, and the write
  paths already carry idempotency keys for the retries that are expected.
- `tests/unit/read-retry.test.ts` (6 tests): transient detection vs domain errors, first-try
  success without sleeping, retry then success with the expected delays, full jitter applied,
  non-transient errors not retried, and exhaustion producing `DATABASE_UNAVAILABLE` after
  exactly the configured attempts.

## Menu images
- The composer renders `next/image` for a product that has an image, with `sizes` so a phone
  does not download a desktop-sized file. Products without an image look exactly as before.
- Remote hosts are config-driven: `MENU_IMAGE_HOSTS` (comma-separated) becomes
  `images.remotePatterns`. Nothing is hardcoded and the default is empty, which means local
  files only.
- Two demo products point at local PNGs under `/public/images`, so the local path works with
  no configuration and no paid host.
- Screenshot `screens/ar-waiter-repeat.png` shows both image cards on the waiter screen.

## One variable drives images and CSP
`MENU_IMAGE_HOSTS` is parsed once in `next.config.ts` and used for both
`images.remotePatterns` and the `img-src` directive, so a host that is allowed to serve an
image cannot then be blocked by the CSP. Verified live: built with
`MENU_IMAGE_HOSTS=cdn.example.test,images.example.test`, the login response carries
`img-src 'self' data: blob: https://cdn.example.test https://images.example.test`; built
without it, the directive stays `img-src 'self' data: blob:`.
Because `next.config.ts` is evaluated during the build, the variable has to be present in the
build environment. That is stated in the README.

## Test state
`npx tsc --noEmit` clean, `npx vitest run` 89/89 across 18 files, `npx next build` clean.

## Customer menus use the same images
The QR and kiosk screens build their product list through `toComposerCategories`, which did not
carry `imageUrl`; it does now, so a customer sees the same card as a waiter. Verified with
`screens/ar-qr-menu.png` (table QR menu, Arabic, images on the bar cards, "order here and pay at
the counter" copy) and `screens/ar-kiosk-menu.png`.
