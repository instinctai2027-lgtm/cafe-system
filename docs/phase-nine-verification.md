# Phase Nine - audit hash chain and append-only writes

## The chain
- `audit_logs.prev_hash` and `audit_logs.entry_hash` (migration `0006_audit_hash_chain.sql`).
- `writeAuditLog` takes a Postgres advisory lock per tenant, reads the previous entry's hash
  and stores a SHA-256 over the entry's own fields plus that previous hash. The lock is what
  stops two concurrent writes from both claiming the same predecessor.
- The chain is per tenant, and separately for platform entries (tenant null).

## Append-only writes
- Migration `0007_audit_append_only.sql` adds a trigger that rejects UPDATE and DELETE on
  `audit_logs`, and a separate one that rejects TRUNCATE. A rewrite now fails at the database,
  not just in application code.
- The two callers that legitimately remove rows - retention pruning and the demo reseed - set
  `app.audit_prune = 'on'` inside their own transaction; the setting is transaction-local, so
  nothing else can inherit it.

## Verification that says where it broke
- `verifyAuditChain(db, { actor })` walks the tenant's rows in write order and returns
  `{ ok, checked, brokenAtIndex, brokenAtId, reason }` where reason is `missing_hash`,
  `broken_link` or `broken_hash`. It reports the first failing row, not just pass or fail.
- Tests: a clean chain verifies; UPDATE and DELETE are refused with the trigger's message;
  a tampered row (trigger disabled, row rewritten) is reported at the right index with
  `broken_hash`; a waiter is refused.
- `scripts/verify-audit-chain.ts` runs: `npx tsx scripts/verify-audit-chain.ts <email>`. It
  prints the tenant, the number of rows checked, the legacy prefix, and the first broken
  index with its id and reason, and exits 1 when the chain is broken. The earlier failure was
  top-level await in a CommonJS transform; it is wrapped in `main()` now.
- `GET /api/audit/verify` returns the same object for the caller's own tenant (409 when the
  chain is broken, 200 when it is intact), requires `audit:read`, and never takes a tenant id
  from the request. A waiter gets 403 and an anonymous request 401.
- Live check in the local database: branch settings changed through the API, endpoint returned
  200 with `checked: 3`; after rewriting one row with the trigger disabled the endpoint
  returned 409 with `brokenAtIndex: 2`, `reason: broken_hash` and that row's id.

## A bug this found
The first hashed entry failed verification against itself. The cause was jsonb: Postgres does
not preserve key order, so an entry hashed before the round trip hashed differently after it.
`hashAuditEntry` now rebuilds every object with sorted keys, and a test asserts that the same
entry hashes the same way whatever order its keys arrive in.

## What a hash chain actually buys, stated plainly
- It catches silent edits and deletions made through the application or by anyone with a
  database account who does not also rewrite every later hash.
- It does **not** stop an attacker with full database credentials. Such a person can disable
  the trigger, rewrite a row and recompute the hashes forward, or replace the whole table.
  The chain makes tampering evident to a reader who holds an earlier copy of the head hash;
  it is not a signature and it does not prove authorship.
- To close that gap you would need to anchor the head hash somewhere the database owner does
  not control (an append-only log service, a signed export to object storage, or a printed
  daily digest). None of that is built.

## Test state
`npx tsc --noEmit` clean, `npx vitest run` 75/75 across 15 files, `npx next build` clean.
