# Phase Three verification (in progress)

## Arabic-first interface

Arabic is the default language for every staff screen and every customer screen; English
is one tap away and the layout is identical in both directions.

| Piece | Where |
| --- | --- |
| Dictionary (Arabic + English, typed keys, interpolation) | `src/lib/i18n/dictionary.ts` |
| Server-side language resolution from the `cms_lang` cookie | `src/lib/i18n/server.ts` |
| Client provider, `t()` and the switch (cookie + `router.refresh()`) | `src/lib/i18n/client.tsx` |
| Toggle shown on the login page and in the app header | `src/components/language-toggle.tsx` |

`<html lang dir>` is rendered on the server from the cookie, so the first paint is already
in the right direction - there is no flash of LTR before switching to RTL.

### RTL specifics

- Layout uses logical utilities (`ms-`, `me-`, `ps-`, `pe-`, `text-start`, `text-end`), so
  the grid, the ticket columns and the settle panel mirror without per-screen overrides.
- Order numbers and prices are wrapped in `<bdi>` where they sit inside Arabic sentences,
  so "#3 · ترابيزة" does not reorder.
- Menu categories and product names come from the database's Arabic columns when the
  language is Arabic, with the English name as the secondary line.
- The receipt keeps a fixed 72 mm column and Latin numerals: thermal printers render
  Arabic shaping inconsistently, and the printed total has to match the printed order
  number.

### Verified visually

Screenshots captured with headless Chrome at 1280×900 plus an 834×1112 tablet view, in
Arabic and English, with `document.documentElement.dir` asserted as `rtl`/`ltr` and the
console checked for errors:

`ar-waiter`, `ar-waiter-tablet`, `ar-kitchen`, `ar-cashier`, `ar-admin`, `ar-qr`,
`ar-login`, `en-waiter`, `en-kitchen`, `en-cashier`.

Two defects the captures surfaced and that were fixed:

1. The waiter page returned 500 because the offline outbox opened IndexedDB during server
   rendering. The server pass now gets an in-memory queue; the browser gets the durable one.
2. In Arabic, menu categories and product names stayed English because the composer read
   only `name`. It now prefers `nameAr` when the locale is Arabic.

### Known gaps

- Kitchen tickets print the product's English name, because the immutable snapshot stores
  one name. Adding `product_name_ar_snapshot` would make the KDS fully Arabic.
- Table zones ("Window", "Outdoor") are free text in the database and are shown as entered.

## Round 2 - Arabic snapshot, alignment, admin surface

Added after the first pass, on review feedback.

### Product-name snapshot for Arabic tickets
`order_items.product_name_ar_snapshot` (migration `drizzle/0002_product_name_ar.sql`) stores
the Arabic name at the moment the line is created, next to the English snapshot. The kitchen
board renders the Arabic snapshot when the UI locale is `ar` and falls back to the English
snapshot when the product had no Arabic name at order time. Old orders created before the
column existed keep showing the English name, which is the intended fallback (visible on
tickets #3 and #5 in `screens/ar-kitchen.png` versus #7 and #9).

### Product card price alignment
The price on a menu card now uses `ms-auto` on a `<bdi>` so it sits at the end of the reading
direction: right in English, left in Arabic. Verified visually in both directions
(`screens/en-waiter.png`, `screens/ar-waiter.png`).

### Other work in this round
- `login_attempts` table and `src/server/auth/login-throttle.ts`: 10 failed sign-ins per
  email or IP within 15 minutes are refused with a 429-style AppError. Wired into
  `/api/auth/login`. Migration `0003_login_attempts.sql`.
- CSP and Permissions-Policy headers in `next.config.ts`.
- 58 mm / 80 mm receipt width toggle in the cashier receipt, with `.receipt-58` print CSS.
- `/reports`: sales by day, product mix, payment mix, shift history (`src/server/services/reports.ts`).
- `/admin/people`: read-only people directory (`src/server/services/users-admin.ts`).
- `tests/integration/admin.test.ts`: 11 tests covering menu, stock, audit, branch scoping,
  people listing, reports and sign-in throttling.

### Test state
`npx tsc --noEmit` clean, `npx vitest run` 45/45 passing, `npx next build` clean.
