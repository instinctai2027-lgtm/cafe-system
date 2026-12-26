# Cafe System

Multi-tenant, multi-branch cafe operations: waiter tablets, self-service QR and kiosk
ordering, a cashier POS, kitchen/bar displays, and the back office, in one codebase.

**Status: Phases One to Ten complete.** Phase One is the project structure, database
schema, seed data and the core order backend. Phase Two is the operational UI on top of
it:  sign-in, the waiter tablet, kitchen/bar displays, the cashier POS with receipts and
shifts, the customer QR and kiosk screens, and the branch admin screen. Everything below
was executed and tested locally; nothing has been pushed or deployed.

---

## 1. What is implemented and proven

| Area | What exists | Evidence |
| --- | --- | --- |
| Schema | 25 tables, 14 enums, composite tenant-safe foreign keys, check constraints, partial unique indexes | `src/db/schema.ts`, `drizzle/0000_init.sql` |
| Append-only ledger | `inventory_ledger` rejects UPDATE/DELETE/TRUNCATE by trigger | `drizzle/0001_append_only_ledger.sql` |
| Seed | One organization, two branches with different settings, tables + QR tokens, menu, modifier groups, branch overrides, inventory + recipes, users for every role | `src/db/seed-data.ts`, `src/db/seed.ts` |
| Auth | scrypt password/PIN hashes, server-side sessions, HTTP-only cookie, session resolved from the database on every request | `src/server/auth/*` |
| RBAC | Permission matrix per role, enforced in services (not the UI), branch-scoped | `src/server/auth/permissions.ts` |
| Order creation | Server-side pricing, immutable snapshots, idempotency, atomic stock deduction, ledger, audit, outbox, all in one transaction | `src/server/services/create-order.ts` |
| State machine | Explicit transitions with permissions, manager PIN, stock reversal | `src/server/services/state-machine.ts`, `transition-order.ts` |
| Payments | Cash/card/wallet, split payments, refunds with manager PIN, shift Z-report | `src/server/services/payments.ts`, `shifts.ts` |
| Webhooks | Durable outbox, per-endpoint deliveries, HMAC signatures, retries with backoff, dead-letter | `src/server/services/webhook-dispatch.ts` |
| Offline contract | Framework-free outbox with IndexedDB storage, idempotency keys, retry classification | `src/lib/offline/*` |
| Waiter PWA | Table picker, menu grid, modifier sheet, cart, notes, submit through the offline queue, queued-order badge, installable manifest + shell worker | `src/app/(app)/waiter/*`, `src/components/order-composer.tsx`, `src/components/use-outbox.ts` |
| Kitchen / bar | Station filter, three live columns, per-item start/ready/picked-up, adaptive polling | `src/app/(app)/kitchen/*` |
| Cashier POS | Open orders, split and mixed payments, receipt preview + thermal print CSS, shift open/close with Z-report | `src/app/(app)/cashier/*` |
| Self-service | Table QR and shared kiosk menus, cart, order placement, confirmation screen | `src/app/order/[token]/*`, `src/app/kiosk/[token]/*` |
| Branch admin | 86 toggle, per-branch price override, stock restock/wastage, audit trail | `src/app/(app)/admin/*` |
| Tests | 107 tests over 23 files, including all ten required scenarios plus item-level preparation | `tests/` |

## 2. Getting started

```bash
npm install
cp .env.example .env          # point DATABASE_URL at your local Postgres
npm run db:migrate            # applies drizzle/*.sql
npm run db:seed               # idempotent; refuses production
npm run dev                   # http://localhost:3000
npm test                      # needs TEST_DATABASE_URL (a throwaway database)
```

The seed prints its demo credentials. All demo users share one password; managers also
have a 4-digit approval PIN (printed by the seed, never stored in plaintext).

### Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js app |
| `npm run typecheck` | `tsc --noEmit` (strict) |
| `npm run db:generate` | Generate a migration from `src/db/schema.ts` |
| `npm run db:migrate` | Apply migrations |
| `npm run db:seed` | Seed demo data (`--force` to recreate) |
| `npm test` | Vitest: unit + integration |

### Prove the install end to end

`node scripts/smoke.mjs` runs against a running `next start` and a freshly seeded database: it
creates its own order, takes a split payment, closes a shift, moves a kitchen item through
preparation, restocks through the ledger, and checks the audit trail and the outbox. It needs
no history, so a new database is the right place to run it.

## 3. Architecture decisions

### Money and quantities are integers
Money is an integer count of minor units (`*_minor`, piastres for EGP). Ingredient
quantities are integer thousandths (`*_milli`: 18 g = 18000). No `numeric`, no floats,
no rounding drift; `orders` even carries a check constraint asserting the total equals
subtotal − discount + tax + service charge.

### Tenant isolation is structural
Every tenant-owned table has `tenant_id`; branch-owned tables also have `branch_id`.
Composite foreign keys include `tenant_id`, so a row cannot reference another tenant's
branch, product or order even with a direct SQL insert. Services re-check on every read
and write: the tenant comes from the session, never from the request body.

`SUPER_ADMIN` is a platform-level role: the account has no tenant of its own
(`users.tenant_id IS NULL`, tied by a check constraint to `is_platform_admin`). Acting
on a tenant requires naming it explicitly, and the access is written to the audit log
(`platform.cross_tenant_access`).

`OWNER` is the tenant-level equivalent and the one a cafe's proprietor gets: it covers
every branch of its own organisation without a `user_branches` row per branch, and it
deliberately does **not** carry `platform:cross_tenant`, so it can never reach another
organisation. A branch role (`BRANCH_MANAGER`, `CASHIER`, `WAITER`, `BARISTA`) stays
pinned to the branch on its assignment. A partnership has several equal owners and none
of them outranks another: any owner may create another owner from `/admin/people`, and
a branch manager may not create one at all. A tenant-wide role covers every branch in
`hasPermission` and `assertBranchAccess`, which is what stopped an owner being told
"you are not assigned to this branch" on their own branch.

### Idempotency
The client generates the key before the first attempt and reuses it on every retry. The
order row carries `(tenant_id, idempotency_key)` unique plus a SHA-256 of the canonical
request. A retry with the same payload returns the original order and touches no stock;
the same key with a different payload is a 409. Concurrent duplicates are caught by the
unique index and resolved by re-reading the winner.

### Stock deduction cannot oversell
Deduction is one conditional statement:

```sql
UPDATE inventory_items SET quantity_milli = quantity_milli - $need
 WHERE id = $id AND tenant_id = $t AND branch_id = $b AND quantity_milli >= $need
RETURNING quantity_milli;
```

Postgres re-evaluates the predicate under the row lock, so the second of two concurrent
orders sees the reduced balance and fails instead of going negative. A check constraint
(`quantity_milli >= 0`) is the backstop. Each movement appends a ledger row in the same
transaction; the ledger is append-only and corrections are compensating entries.

### The state machine owns `orders.status`
Nothing else sets it. Each transition declares its permission, whether a manager PIN is
required, and whether stock must be returned. Transitions lock the row
(`SELECT … FOR UPDATE`) and are guarded by a version column, so two tablets cannot both
apply a change and a stale screen gets a 409 rather than overwriting newer work.

### Outbox, not fire-and-forget
Webhook events are inserted in the same transaction as the order, then delivered from a
separate request (`POST /api/internal/outbox/drain`, shared secret) that claims due
deliveries with `FOR UPDATE SKIP LOCKED`. Failures back off and eventually dead-letter;
they never roll back a sale.

### Database driver
Production uses `@neondatabase/serverless` over its WebSocket pool, because order
creation needs interactive transactions and row locks - the HTTP driver cannot do that.
Local development and tests use `node-postgres`. Both are exposed as one `Database` type,
so no service knows which is in play. Use the pooled `-pooler` Neon host in
`DATABASE_URL` so serverless invocations reuse connections.

## 4. API

All responses are `{ ok: true, data }` or `{ ok: false, error: { code, message, details, retryable } }`.

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/api/auth/login` | Sets an HTTP-only session cookie |
| POST | `/api/auth/logout` | Revokes the session server-side |
| GET | `/api/auth/session` | Actor, roles, permissions |
| GET | `/api/health` | Includes a real database round-trip |
| POST | `/api/orders` | Staff order. `Idempotency-Key` required |
| GET | `/api/orders?branchId=&since=&status=&station=` | Polling list with cursor |
| GET | `/api/orders/:id` | Tenant- and branch-scoped |
| POST | `/api/orders/:id/status` | State machine transitions |
| POST | `/api/orders/:id/payments` | Split payments; marks the order paid when covered |
| POST | `/api/public/orders` | QR table or kiosk; no session |
| GET | `/api/public/menu?qrToken=` / `?kioskToken=` | Customer menu |
| GET | `/api/menu?branchId=` | Staff menu with branch overrides |
| POST | `/api/internal/outbox/drain` | `x-internal-secret`; webhook worker |
| GET | `/api/branches` | Branches this account may use |
| GET | `/api/inventory?branchId=` | Stock with low-stock flags |
| POST | `/api/inventory/:itemId/adjust` | Restock / wastage, ledgered |
| PATCH | `/api/menu/products/:productId` | 86 flag and branch price override |
| POST | `/api/orders/:id/items/:itemId/status` | Kitchen/bar item transitions |
| GET/POST | `/api/shifts` | Current shift / open a shift |
| POST | `/api/shifts/:shiftId/close` | Close with counted cash and Z-report |
| GET | `/api/audit?branchId=` | Audit trail |

## 4a. Language and direction

Arabic is the default interface language; English is one tap away from the header (and from
the login page). The choice is a cookie, and `<html lang dir>` is rendered on the server
from it, so the first paint is already in the right direction. Every string lives in
`src/lib/i18n/dictionary.ts`; no layout lives there. Layout uses logical spacing utilities
(`ms-`/`me-`/`ps-`/`pe-`, `text-start`/`text-end`), so grids, ticket columns and the settle
panel mirror correctly without per-screen RTL overrides. Order numbers and prices are
wrapped in `<bdi>` inside Arabic sentences so they do not reorder. Receipts stay LTR with
Latin numerals because thermal printers render Arabic shaping inconsistently.

## 4b. Screens

| Route | Who | What it does |
| --- | --- | --- |
| `/login` | everyone | Email + password, HTTP-only session cookie |
| `/waiter` | waiter, cashier, manager | Table → menu → modifiers → cart → send. Orders survive a dropped connection. |
| `/kitchen` | barista, manager | Live tickets by station, item-level start/ready/picked-up |
| `/cashier` | cashier, manager | Settle orders (split/mixed), print a receipt, open and close the shift |
| `/admin` | manager | 86 products, change one branch's price, restock, read the audit trail |
| header | everyone | language switch (العربية / English) |
| `/order/<qr-token>` | customer | Table menu, order, pay at the counter |
| `/kiosk/<kiosk-token>` | customer | Shared kiosk, dine-in or takeaway |

The app is installable (manifest + service worker). The worker caches the shell and
deliberately never caches `/api/`: an order has to travel through the IndexedDB outbox,
not through a stale HTTP response.

## 5. Offline behaviour and its limits

The tablet writes every order to IndexedDB before the first network attempt, with the
idempotency key generated at that moment, and retries with backoff when connectivity
returns. Retrying is safe because the key travels with the request.

Limits, stated plainly: an offline tablet cannot know current stock or current prices.
The server therefore rejects a stale submission with an actionable error
(`PRICE_CHANGED` with both totals, `PRODUCT_UNAVAILABLE`, `INSUFFICIENT_STOCK` with the
required and available amounts), and the outbox parks it for a human instead of retrying
forever. Offline mode is "queue and reconcile", not "guaranteed to be accepted".

## 6. Deployment (Vercel + Neon)

The exact step-by-step, including the repository name and the env vars by name, is in
`docs/deploy-runbook.md`. Nothing there has been executed.

1. Create a Neon project and copy the **pooled** connection string.
2. Create a Vercel project from this repository; set `DATABASE_URL`, `SESSION_SECRET`,
   `INTERNAL_JOB_SECRET`, `WEBHOOK_TIMEOUT_MS`, `WEBHOOK_MAX_ATTEMPTS`, and
   optionally `MENU_IMAGE_HOSTS` (comma-separated hostnames for product images).
3. Run `npm run db:migrate` once against the Neon database (from a machine, with
   `DATABASE_URL` set). Do **not** run the seed against production unless you intend to.
4. Schedule a cron (Vercel Cron or any pinger) to `POST /api/internal/outbox/drain`
   every minute with `x-internal-secret`.
5. Check the audit chain on the same schedule: `npx tsx scripts/verify-audit-chain.ts
   <admin email>` exits non-zero when a row has been rewritten, or call
   `GET /api/audit/verify` with a manager session.

Free-tier notes: Vercel Hobby is for non-commercial use, so a commercial deployment
needs a paid plan. Neon Free sleeps when idle; the first request after a pause is slower
and `@neondatabase/serverless` reconnects transparently. Nothing in this build requires a
paid service, a persistent worker or extra infrastructure.

## 6a. Self-hosted server (one Windows PC)

The same build runs as the cafe's own server: the app and PostgreSQL on one PC,
the till and the other screens talking to it over the local network, no cloud in
the sales path. Full instructions in `docs/local-server-windows.md`.

- Install: Node.js 22 LTS and PostgreSQL 16, both free and card-free, then
  `powershell -ExecutionPolicy Bypass -File scripts\local\setup-windows.ps1 -Seed -AutoStart`.
- Run: `node scripts\local\start.mjs` - it waits for PostgreSQL, applies pending
  migrations, then starts the web server.
- Check: `npm run local:preflight`, then `GET /api/health` (a real database
  round-trip).
- Back up and restore: `npm run local:backup` and `npm run local:restore -- <dump> --yes`.
  The backup script re-reads every archive it writes and prunes old ones; the
  restore script prints row counts, because a zero exit code is not proof.

Verified on PostgreSQL 16: a fresh database was created, all 20 migrations
applied, demo data seeded, a staff login and an order (stock deducted, service
charge applied) completed, the server was restarted and the order was still
there, a dump was taken and restored into a separate database with matching row
counts. The offline claim was measured, not assumed: with every non-loopback
connection blocked at the socket layer, sign-in, menu, order creation and the
cashier screen all completed with zero blocked attempts and zero failed browser
requests.

## 7. Known limits / hardening left

- **Self-hosting has no public entry point in this build.** `docs/local-server-windows.md` covers the
  local server only: no tunnel, no custom domain, no automatic failover. WhatsApp/SMS and card
  confirmations still need the internet, so customer OTP sign-in does not work with the line down.
- **The customer display mirrors the till, not the newest order.** `display_state` holds one pointer
  per branch: the cashier publishes the order they are working on (`POST /api/display/publish`, needs
  `order:read` on that branch) and `/display/<kioskToken>` reads it back through a branch-scoped
  query, so the screen shows exactly what the order says - items, discounts, tax, service charge,
  total, the payment methods the branch takes - and a welcome screen when nothing is published. No
  customer name or phone number ever reaches that screen.
- **A customer's barcode is random, replaceable and not their phone number.** Twenty characters from a
  32-letter alphabet over 19 random bytes, prefixed `C`; the unique index refuses a duplicate and no
  lookup caches it, so replacing it (from the customer's own page, three times an hour at most) makes
  the old one stop working at once. Scanning it at the counter is the same lookup as typing the phone:
  the cashier's customer field searches by barcode and links the customer to the order.
- **The screens hear about a change instead of polling.** `GET /api/events?branch=…` is a
  server-sent stream that carries one thing: a change signal for that branch. Staff authenticate with
  their session (`order:read` on the branch); a device uses the branch's kiosk token. The stream
  closes after 25 seconds and the browser reconnects, which keeps the serverless function inside its
  limit, and a 15-30 second interval stays as the fallback for a network that will not hold it open.
  The payload never contains an order - the page re-reads itself through the normal, checked route.
- **Orders carry a barcode.** The customer's confirmation and their account page draw a Code 128
  barcode of the order number (JsBarcode, client-side, no network call), and the cashier's field
  accepts a scanner typing that number and filters both order lists to it.
- **The stuck-order counter only counts work somebody can do.** Orders at a branch that is closed are
  counted separately and reported as a cleanup note, because nobody can serve them and counting them
  kept the banner amber for days over rows nobody could act on.
- **The pickup screen is a public page keyed by the branch's own token** (`/pickup/<kioskToken>`).
  It shows order numbers that are `READY` and nothing else - no name, no phone, no amount - and it
  refreshes itself every ten seconds until the real-time channel exists. A collected order leaves the
  screen on the next refresh. It is a plain refresh, not a push: that is honest about what it is and
  costs the database one small query per screen per ten seconds.
- **Changes made straight in the database are recorded, not hidden.** The audit log is append-only
  and hash-chained, so history is never rewritten to cover a direct insert. Instead
  `writeSystemEvent` appends an entry (actor null, role SYSTEM, action
  `system.out_of_band_change`) that names what was added and why, and
  `scripts/record-system-events.ts` records the three rows that were added by hand on 2026-12-26: the
  OWNER role row, the owner account and the verification customer. The health check now compares the
  newest entry with the entry before it **in its own organisation's chain** - it used to compare
  against whatever row happened to precede it globally, which called a healthy log broken as soon as
  two organisations both wrote - and it reports documented system events as information, not as a
  fault. A real break (a predecessor hash that does not match) is still a failure.
- **The customer site has its own accounts, separate from staff accounts.** A customer signs in
  with an Egyptian mobile number and a six-digit code sent on WhatsApp through the cafe's Evolution
  bridge. The code is stored as a hash, expires in five minutes, is consumed once, and stops after
  five wrong attempts; a phone can ask for three codes per fifteen minutes and an address ten. The
  customer session is its own cookie (`cms_customer`) against `customer_sessions`, and it grants
  nothing inside the staff app - the two principals never share a session.
- **Money and points are ledgers.** `wallets` and `loyalty_accounts` carry a balance for reading,
  and every movement is a row in `wallet_transactions` / `loyalty_transactions` naming the balance it
  produced, written inside the transaction that locked the account with `SELECT ... FOR UPDATE`.
  A balance can be rebuilt from its history, and a database check refuses a negative balance even if
  the service rule were skipped. Six concurrent debits against a balance that affords three end with
  exactly three successes.
- **The customer's order is priced by the server.** The cart sends product ids and quantities only;
  tax and the branch's service charge are applied server-side, so the cart shows a subtotal and the
  confirmation shows the real total. Payment is cash at the counter for now; the wallet payment is
  the next step, and the API does not accept a wallet payment until that lands.
- **`next dev` cannot be used to check client-side behaviour in a browser.** The CSP forbids
  `unsafe-eval`, which Next's dev-mode HMR needs, so React never hydrates and clicks do nothing in
  development. Verify against `next build && next start`. Relaxing the CSP for development only is
  part of the deferred security work.
- **The manager PIN is counted per branch.** A four-to-six digit PIN is a few thousand guesses, so
  `verifyManagerPin` allows 20 attempts per branch per fifteen minutes before it compares any hash.
  The counter uses its own connection rather than the order's transaction on purpose: a count that
  rolled back with the failed attempt it was guarding would count nothing.
- **Request bodies are capped at 256 KB.** `readJson` refuses a larger body before parsing it, by
  `content-length` when the client sends one and by the measured size when it does not (a chunked
  body carries no length). The biggest legitimate payload - an offline outbox batch from a waiter's
  phone - is several times smaller than that.
- **The public routes are rate limited; the staff screens are not counted.** `POST
  /api/public/orders` allows 10 requests per minute and `GET /api/public/menu` 120, counted per
  client address and per QR/kiosk token, so one table cannot spend the branch's budget and a shared
  cafe Wi-Fi does not either. The counters live in `rate_limits` because serverless instances reset
  anything held in memory: one row per bucket, one atomic upsert per request, the row reused when
  the window rolls over, and a sweep of rows untouched for an hour that runs only on the first hit
  of a window. Staff screens poll every few seconds and deliberately write nothing - a counter per
  poll would cost more Neon time than the traffic it stops. The address comes from
  `x-vercel-forwarded-for` first (written by the platform, so a client cannot forge it), then
  `x-real-ip`, then the last hop of `x-forwarded-for`; the first entry of that list is a client
  claim and is never trusted. Login keeps its own failure throttle, which is a different thing: it
  counts failures per email and address in a window and blocks the account, not the route.
- **The audit trail has a screen** (`/admin/audit`) with the chain verdict on it, so a manager
  can check it without a terminal. The verifier is also a CLI and an endpoint.
- **Audit tamper evidence is only as good as the database owner.** The chain plus the
  append-only trigger catch edits made through the application. Someone with full database
  credentials can disable the trigger, rewrite a row and recompute the hashes forward.
  Anchoring the head hash outside the database is not built.
- **Audit retention is a command, not a scheduler.** `npx tsx scripts/prune-audit.ts <admin
  email> <days>` prunes with a 30-day floor, runs as a real admin, and writes its own audit
  entry. Wiring it to a monthly cron with a service account is an operational step, not code.
- **Discounts** work at order level and at line level ("الشاي على حسابنا"), percent or fixed
  amount, manager PIN above 10 percent of the line or the order, audited either way. A refund
  does not re-open a discount.
- **A stuck table can be freed by hand.** The floor screen has a «فضّي» action on any table that is
  not free, because a table whose order ended somewhere the system did not see would otherwise stay
  busy until someone settled a bill that no longer exists. It is a manual override of a state the
  system maintains, so it is narrow: with nothing open on the table it just frees it; with an order
  that still owes money it refuses until a manager PIN arrives, and then cancels that order through
  the normal state machine (the payment already recorded stays recorded, the rest stays unpaid)
  rather than detaching the bill from its table. An order that is fully paid is never cancelled.
  Every path writes `table.freed_manually` to the audit log with the actor, the table, the orders it
  cancelled and the unpaid amounts it named.
- **Health is measured, not pinged.** `GET /api/health/report?token=…` (or a bearer
  `HEALTH_TOKEN`) runs five checks, records a sample in `health_samples`, and only then decides
  whether to notify. The checks and their bands: database round trip, median of three
  (warn 300 ms, fail 1200 ms); orders that have not moved for four hours (warn 1, fail 5);
  outbox events due more than ten minutes ago (warn 1, fail 10); the newest audit entry no
  longer chaining from the one before it (fail); failed requests in the last fifteen minutes
  (warn 3, fail 15, or a threefold jump over the previous window). The endpoint answers 200
  with the numbers even when they are bad, because the case it can never report is the one
  where the app is not answering at all - that is what an external monitor watching this URL
  is for, and it needs no account inside the app.
- **The outbox has no consumer in this build.** `outbox_events` is a webhook queue: every order,
  payment, kitchen move, stock warning and shift close writes an event, and `dispatchOutbox` fans
  events out to rows in `webhook_endpoints`. There is no way to register an endpoint from the app
  (no screen, no API, no variable), and nothing else - no email, no message, no integration -
  reads these events. So nothing is delivered by the outbox today, and the health check says
  "nothing to deliver" rather than reporting a backlog it would otherwise report forever. The
  moment an endpoint exists, the drain needs something to call
  `POST /api/internal/outbox/drain` on a schedule with `INTERNAL_JOB_SECRET`; until then the drain
  has nothing to do and `DELIVERED` on an event does not mean somebody was told.
- **Alerts are quiet by design.** One message when the state gets worse, one when it recovers,
  and a reminder every six hours while it stays bad; never on every poll. A run is treated as
  a warm-up - recorded, not announced - when nothing has been measured for thirty minutes,
  which is exactly the first minutes after a cold start, so a quiet morning does not alert on
  Neon resuming. The message names the measured number and what it means in Arabic, because an
  alert he cannot act on is worse than none.
- **Alert channels are configuration, not code.** `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID`
  send through Telegram; `ALERT_SMTP_HOST`, `ALERT_SMTP_PORT`, `ALERT_SMTP_USER`,
  `ALERT_SMTP_PASS`, `ALERT_EMAIL_TO` send by email. With none set the monitor still records
  samples and sends nothing. `HEALTH_TOKEN` protects the endpoint; without it the route
  answers 503 and does nothing.
- **The admin screens carry the same verdict.** A banner above the content, for `admin:manage`
  roles only, naming each failing check with its number and its sentence, in Arabic and English.
  A waiter, cashier or kitchen screen never shows it: they cannot act on it mid-shift.
- **Server messages are codes, and the screens own the words.** The API answers with a
  stable code (`BRANCH_FORBIDDEN`, `PRICE_CHANGED`, ...) plus an English message for logs and
  scripts. Every screen that shows a failure maps the code through
  `src/lib/ui/error-message.ts` into the dictionary, so an Arabic screen cannot print an
  English sentence and the same refusal reads the same way everywhere. A screen may rename
  one code for its own context (the change-password screen reads `INVALID_CREDENTIALS` as
  "the current password is not correct"). `tests/unit/error-message.test.ts` fails the build
  if a new code has no sentence in either language.
- **Customers are accounts, not free text.** `customers` holds one row per
  normalized Egyptian mobile number (+20 1XXXXXXXXX, whichever way it was typed),
  with a random barcode that does not contain the number. Customers live outside
  `users`/`roles` on purpose: a customer must never be able to hold a staff
  session, so they get their own table and their own session table. A cashier
  order (source `POS`) is refused with `CUSTOMER_REQUIRED` unless it names a
  customer; waiter, table-QR and kiosk orders are unchanged. The cashier's new
  order screen (`/cashier/new`) searches by number, name or barcode and can open
  an account without leaving the order. The order keeps the customer's name and
  number as they were at the moment of sale, so a receipt never changes because
  somebody later fixes a spelling.
- **Service mode is per branch.** `branches.service_mode` is `WAITER_SERVICE` or
  `SELF_SERVICE`, defaulting to waiter so existing branches behave exactly as
  before. A self-service branch's floor screen says orders are taken at the
  cashier instead of showing tables; the mode is set on `/admin/branches`.
- **Messages go through one sender, and send nothing by default.** `sendMessage` is
  the only way anything reaches a customer: it reads the organisation's settings, and
  it answers with a result (`SENT`, `FAILED`, `SKIPPED` plus a reason) instead of
  throwing, so creating an account or taking an order never fails because a message
  could not be delivered. `messaging_settings` holds the Evolution API base URL,
  instance and key per organisation, editable on `/admin/messaging` because the
  bridge is a container on his own PC behind a tunnel whose address changes on every
  restart - a new address is a settings edit, not a deploy. The key is write-only:
  the screen can say one is stored, never show it. `dry_run` is **on by default** and
  nothing is sent while it is on; the screen's test button sends one real message,
  and only to a number on that organisation's test list. A send is capped at eight
  seconds because a dead tunnel hangs instead of refusing. SMS has no provider in
  this build, is refused when somebody tries to switch it on, and sends nothing.
  **Not built yet:** the campaign queue (choose recipients, queue with a rate limit,
  per-recipient status, send log, opt-out) and the customer-facing website that
  consumes these messages.
- **Error rate comes from real requests.** The API wrapper records every 5xx into
  `error_events` (path, status, code) and the check counts them; recording a failure can never
  be the reason a request fails.
- **A real organisation is created by a script, and the demo is removed by one.** There is no
  screen for creating an organisation: `npm run tenant:create -- --org-name … --slug … --branch …
  --admin-email …` creates the organisation, its first branch with real rates and currency, and
  one admin whose password is generated and printed **once**. `npm run tenant:purge -- --keep
  <slug> --purge <slug> --confirm <slug>` removes an organisation from a database that may also
  hold a real one: it refuses without `--keep` naming an organisation that exists, refuses when
  `--keep` and `--purge` match, prints both organisations' row counts before touching anything,
  and is a dry run until `--confirm` repeats the slug. `docs/go-live.md` is the ordered sequence.
- **A password somebody else chose has to be replaced by its owner.** Every account created
  with a password another person picked - the tenant script's first admin, anyone added on
  `/admin/people`, anyone whose password a manager resets - carries
  `users.must_change_password`. The session resolves that flag on every request and the app
  sends the person to `/account/password` and nowhere else until they set their own. The
  endpoint requires the current password even though the session is trusted, refuses the
  password already in use, clears the flag only on success and revokes every other session
  on the account so the old password stops working on the tablet left open at the counter.
  A PIN is not a login and does not trigger any of this.
- **Reports** cover sales by day, product mix, payment mix, stock usage (from the inventory
  ledger) and shift history, each with CSV export.
- **Payment providers**: only the counter adapter exists. `src/server/payments/provider.ts`
  defines the interface and a registry, and `GET /api/payments/providers` lists what the
  build can settle. Adding an online provider is code plus a business decision; nothing
  outside the counter path is wired to it yet.
- **Discount codes** are the manager's way to hand a cashier a discount without standing
  at the counter: a code carries the value and the reason, and the cashier types it into
  the discount field, which then shows what it gives before anything is applied. A
  ONE_TIME code is spent by exactly one order (the row is locked and the counter checked
  in the same transaction); a STANDING code is a campaign such as BLCKFRIDY10 and works
  until it is revoked or expires. There is exactly one authorisation per discount: a code
  needs no PIN, because the manager already chose the value, and a PIN path is unchanged
  for discounts a cashier types in themselves. Codes are created and revoked on
  `/admin/discount-codes`, which needs `admin:manage`; a cashier cannot create or list them.
- **The cashier cannot change the total.** The amount above the pay button is the order's
  own amount due, read-only; recording less than that is the explicit split-payment step,
  and the server still computes every total from the order's own subtotal.
- **The screen and the till agree on the total.** The waiter tablet, the table QR page and
  the kiosk show subtotal, service charge and tax as separate lines and the total below them,
  computed with the same helpers the server prices with (`applyBasisPoints`), and that total
  is what the order carries as `expectedTotalMinor`. Before this, the screen sent the subtotal
  while the server priced subtotal + service + tax, so on any branch with a rate set every
  order from a screen was refused as PRICE_CHANGED. `tests/unit/order-totals.test.ts` pins the
  two calculations together.
- **A refused order is visible, not silently queued.** If the server answers with a code that
  needs a human (PRICE_CHANGED, PRODUCT_UNAVAILABLE, INSUFFICIENT_STOCK, MODIFIER_INVALID),
  the order stays in the tablet's outbox as `needs_review`, the composer shows a plain
  Arabic/English line saying nothing was sent and why, the cart is kept so it can be fixed,
  and the header badge turns red with the count instead of saying "all sent". The badge is
  also the dismiss button: those entries are never retried, so a person clears them.
  `node scripts/offline-proof.mjs` proves this by changing the branch's rate under a running
  tablet and checking the message, the badge and the held entry.
- **Receipts** print the order-level discount and any per-item discount on its own line under
  the item, so a struck-down line is explained on the paper, not just on screen. The same
  lines go to the ESC/POS path.
- **Printing** has two separate paths. The default is the browser printing a styled page at
  58 mm or 80 mm. The optional hardware path is `GET /api/orders/[id]/receipt/escpos`, which
  returns ESC/POS bytes for a local print agent; it is a download rather than a device write
  because a serverless function cannot own a printer. The bytes are UTF-8, so Arabic needs a
  printer with a suitable code page or a transliteration step - neither is built.
- **Offline** queues orders and replays them with the same idempotency key, proven in a real
  browser. It cannot know current stock or prices until it syncs; the waiter sees the queue
  badge and a per-order result.
- **Menu images**: local files under `/public` work today (two demo products use them) and
  remote hosts come from `MENU_IMAGE_HOSTS`; the same variable drives both
  `images.remotePatterns` and the CSP `img-src`, so a host cannot render-block itself. It is
  read when `next.config.ts` is evaluated, which is build time, so it must be set in the build
  environment (Vercel project env vars), not only at runtime.
- **Transient database failures**: every read entry point retries up to 3 times with
  exponential backoff and full jitter - menu, orders, branches, reports, inventory, audit,
  tables, the open shift and the people directory - then returns `DATABASE_UNAVAILABLE`
  (503, retryable). Any request that still hits a dead connection, including the session
  lookup, maps to the same 503. Writes never retry through this path; they rely on
  idempotency keys.
- **When a screen fails** it shows a plain bilingual boundary with a retry and a reference
  number, not a stack trace. That covers the server-side failures; a browser that loses the
  network entirely still shows the offline queue behaviour instead.
- **Cross-site requests**: the session cookie is `HttpOnly`/`SameSite=Lax`/`Secure` in
  production and every mutation passes an `Origin` check in the shared route wrapper. Requests
  without an `Origin` header are allowed by design, so a compromised browser extension or a
  leaked cookie is still a session; the guard is not a substitute for protecting the token.
- **Manager approval** checks the PIN against branch managers only. Per-action approvals live
  in the audit log rather than their own table.
- **Recipe modifiers are additive** (an extra shot adds coffee); a swap model (oat milk
  replacing dairy) would need signed recipe quantities.
- **People**: search, role and branch changes, password and PIN reset all work from the UI.
  There is no bulk import and no per-person activity view.
