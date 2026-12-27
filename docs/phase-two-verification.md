# Phase Two verification

Executed locally against the built app (`next build` + `next start`) and the local
Postgres, with the demo seed.

## What was exercised

| Flow | How | Result |
| --- | --- | --- |
| Sign-in | `/login` in a real Chrome session, wrong password rejected, cookie set | works |
| Waiter order | Table → product → modifier sheet → cart → send | order created, sent to the right station |
| Offline queue | Outbox writes to IndexedDB before the request; retries with the same key | covered by `tests/unit/offline-outbox.test.ts` |
| Kitchen board | Live polling, per-item start/ready/picked-up | item and order statuses advance |
| Cashier | Partial cash payment, remaining on card, order marked PAID, receipt preview | works |
| Shift | Open with a float, close with counted cash | Z-report totals CASH 5000 / CARD 2700, variance 0 |
| QR ordering | `/order/<token>` menu + order | order created for that table |
| Kiosk | `/kiosk/<token>` menu | renders; takeaway allowed |
| Admin | 86 toggle, price override, restock, audit list | all persisted and audited |
| Webhook worker | `POST /api/internal/outbox/drain` with the secret | 9 events fanned out; wrong secret → 403 |

## Automated tests

`npx vitest run` → 9 files, 35 tests, all passing (Phase One's 32 plus three for
item-level preparation).

## Visual checks

Screenshots captured with headless Chrome at 1280×900 (plus a 834×1112 tablet view) and
inspected: `/login`, `/waiter`, `/waiter` (tablet), `/kitchen`, `/kitchen?station=BAR`,
`/cashier`, `/admin`, `/order/<token>`, `/kiosk/<token>`.

The first capture surfaced a real defect: the waiter page returned a 500 because the
outbox tried to open IndexedDB during server rendering. Fixed by giving the server pass
an in-memory queue and the browser the durable one; the second capture reported zero
console errors.

## Known gaps

- No screen yet for user/role/branch management.
- Receipts are 80 mm; 58 mm needs its own print rule.
- No login rate limiting (documented in the README).
