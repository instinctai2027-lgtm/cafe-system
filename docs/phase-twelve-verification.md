# Phase Twelve - the documented install, proven on a virgin database

The README tells someone to create a database, migrate, seed and run. This phase ran exactly
that against a brand-new database (`cms_fresh`) and then ran the end-to-end smoke script
against it, so the handover instructions are proven rather than assumed.

## What was fixed to make it true
The smoke script only worked against a database that already had history:
- it picked "the first open order" and crashed when a fresh seed had none. It now creates its
  own order first, with a bar item and a kitchen item, and then targets that order.
- it failed when a shift was already open from an earlier run. It now uses the open shift.
- it looked for a kitchen ticket among open orders after paying the first one, so the ticket
  was gone. It now creates a separate open order for the kitchen flow, which is also a more
  honest test: a paid order is deliberately not on the kitchen board.
- it used a product that is not available in the seeded branch and a modifier id from the
  wrong group; both are corrected, and the required Size modifier is supplied.

## The run
`drop database cms_fresh; create database cms_fresh; npm run db:migrate; npm run db:seed;
next start` then `node scripts/smoke.mjs`, all green:
86 toggle, price override, shift open, order create, partial payment, final payment, shift
close with Z-report, item start, item ready, restock through the ledger, audit trail, outbox
drain, and a 403 for a bad internal secret.

Database afterwards: 16 audit entries, all 16 carrying a chain hash.

## README
The getting-started section now says the smoke script is self-contained and safe to run
against a freshly seeded database, and that it creates the data it needs.
