# Phase Fifteen - the audit trail on screen, with the chain check where people look

The chain verifier existed as a CLI and an endpoint, which is where an operator looks. An owner
looks at the admin screens, so the audit trail now has its own page and the chain check sits on
it.

## What exists now
- `/admin/audit`: the newest 50 entries for the caller's tenant (action, entity type, a short
  entity reference, timestamp), linked from the admin screen, in Arabic and English.
- A "verify chain" button that calls `GET /api/audit/verify` and renders the verdict in place:
  how many entries verified and how many predate the chain, or the first broken index with the
  reason and the row id. A broken chain answers 409 and the page reads the body rather than
  treating it as a failed call.
- Entry references show the tail of the id rather than the head, because the seeded and
  generated UUIDs share a long zero prefix and the head is meaningless on screen.

## Evidence
- Screenshots `screens/ar-audit-chain.png` and `screens/en-audit-chain.png`: the Arabic page
  after pressing verify shows "42 قيد متحقق، و0 من قبل ما السلسلة تبدأ" (42 entries verified,
  0 from before the chain), with the entry list underneath.
- Console errors empty in both directions.

## Test state
`npx tsc --noEmit` clean, `npx vitest run` 94/94 across 20 files, `npx next build` clean. The
endpoint itself is covered by the audit-chain integration tests.

## Retention command
`scripts/prune-audit.ts <admin email> [days]` runs the existing `pruneAuditLogs` as a real
admin rather than a synthetic system actor, so the prune entry names a person. Verified against
the local database (`deleted: 0` with a 365-day window on a young log). The README says plainly
that scheduling it is an operational step.
