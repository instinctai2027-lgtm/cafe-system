# Phase Seven - people search and audit retention

## People search
- `listUserDirectory` takes an optional `query` and filters on name or email with a
  case-insensitive match, still scoped to the tenant.
- `/admin/people` has a search box (`?q=`), a clear link, and keeps the query in the field.
- `tests/integration/people-admin.test.ts` gained a test for a name match, an email match and
  an empty result.

## Audit retention
- `pruneAuditLogs(db, { actor, olderThanDays })` deletes audit rows older than the window for
  the actor's tenant, refuses a window under 30 days, requires `admin:manage`, and writes its
  own `audit.pruned` entry with the count so a prune is never silent.
- Two tests: an old entry is removed while a recent one survives and the prune is recorded;
  a short window and a non-admin are both refused.

## Evidence
- `npx tsc --noEmit` clean, `npx vitest run` 70/70 across 14 files, `npx next build` clean.
- Screenshots `screens/ar-people-search.png` and `screens/en-people-search.png`: searching
  "cashier" returns exactly the two cashiers, with the new PIN field in each row.

## Still open
- Pruning has no scheduler or CLI entry point yet; it is a service call a cron or an admin
  action would invoke.
- Audit entries are still not tamper-evident (no hash chain).
- Per-item discounts.
