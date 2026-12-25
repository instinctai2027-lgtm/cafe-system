# Phase One verification checklist

Everything below was executed in this build, not inferred.

## Commands and results

| Step | Command | Result |
| --- | --- | --- |
| Types | `npx tsc --noEmit` | clean, no errors |
| Migrations | `npx tsx src/db/migrate.ts` | 2 migrations applied, 25 tables, 2 triggers |
| Seed | `npx tsx src/db/seed.ts --force` | demo org, 2 branches, 11 tables, 10 products, 5 modifier groups, 16 modifiers, 12 inventory items, 8 users |
| Tests | `npx vitest run` | 8 files, 32 tests, all passing |
| Build | `npx next build` | 14 routes compiled, static page + 13 dynamic API routes |

## Required test scenarios (spec §7, Deliverable 4)

| # | Scenario | Test |
| --- | --- | --- |
| 1 | Successful order creation | `tests/integration/orders.test.ts` → creates an order, snapshots it, takes stock, writes audit + outbox |
| 2 | Duplicate submission, same key | `orders.test.ts` → returns the same order, stock taken once |
| 3 | Key reuse with a different payload | `orders.test.ts` → `IDEMPOTENCY_KEY_REUSED` |
| 4 | Cross-tenant and cross-branch access | `isolation.test.ts` → `TENANT_FORBIDDEN`, `BRANCH_FORBIDDEN`, `FORBIDDEN`, plus platform-admin audit |
| 5 | Invalid modifier selections | `pricing.test.ts` (required, foreign, over-max) and `orders.test.ts` (missing required) |
| 6 | Out-of-stock product, insufficient ingredients | `orders.test.ts` → `PRODUCT_UNAVAILABLE`, `INSUFFICIENT_STOCK` |
| 7 | Concurrent inventory deductions | `concurrency.test.ts` → 6 parallel orders, exactly 2 succeed, stock lands on 0 |
| 8 | Invalid status transitions | `transitions.test.ts` → `INVALID_TRANSITION`, plus the full happy path |
| 9 | Transaction rollback on failure | `orders.test.ts` → no order row, no ledger row, stock unchanged |
| 10 | Webhook failure without losing the order | `webhooks.test.ts` → 500 endpoint, delivery retried, order still readable, then delivered with a verified HMAC signature |

Also covered: append-only ledger (trigger), manager-PIN approval and stock reversal on
cancellation, stale-version conflicts, offline outbox retry classification, money and
allocation arithmetic.

## Manual checks performed

- `GET /api/health` against the local database returns `{ status: "ok", database: "reachable" }`.
- Seed rerun without `--force` reports "already present" instead of duplicating.
- `inventory_ledger` UPDATE is rejected by the database (`restrict_violation`).
