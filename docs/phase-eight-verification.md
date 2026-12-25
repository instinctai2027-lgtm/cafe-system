# Phase Eight - the offline outbox, proven in a real browser

The outbox had only ever been exercised by unit tests and a script that never took the
network away. This phase drives it with Chrome's own offline switch, which is what a waiter
walking into a dead spot actually gets.

Harness: `scripts/offline-proof.mjs` (queue, reconnect, mid-flight), `scripts/replay-proof.mjs`
(idempotent replay) and `scripts/offline-sync-diag.mjs` (timing). Orders are created through
the waiter screen; the outbox is read straight out of IndexedDB; the database is checked with
SQL afterwards.

## 1. Two orders with the network down
- `page.setOfflineMode(true)` plus an `offline` event, then two Espressos sent.
- Result: two entries in IndexedDB, both `pending`, distinct idempotency keys, and the badge
  reads "2 waiting" (`screens/ar-offline-queued.png`).

## 2. Network back
- `setOfflineMode(false)` plus an `online` event. The outbox flushed on its own, with a
  backoff: the entries reached `sent` after about 10 seconds (`screens/ar-offline-synced.png`).
- Database: order #17 and #18, one row each, in the order they were queued.
- Duplicate scan across the whole `orders` table: `select count(*) from (select
  idempotency_key from orders group by 1 having count(*) > 1) d` returned **0**.

## 3. Response lost after the server committed
- The case that breaks idempotency in the wild is the request that arrives, is written, and
  whose response never comes back.
- `scripts/replay-proof.mjs` sends the same payload twice with the same idempotency key:
  first attempt `201` creating order #20, second attempt `200` with `replayed: true` for the
  same order #20. The table holds exactly one row for that key.
- The browser path is covered too: a queued order whose first attempt failed (`attempts: 2`,
  "Failed to fetch") was retried by the outbox and landed once, order #19
  (`screens/ar-offline-midflight.png`).

## What this found
- The outbox retries on a backoff, so a waiter sees the badge for roughly ten seconds after
  connectivity returns. That is correct behaviour but worth knowing before someone reports
  it as a bug.
- Sent entries stay in the store as a log rather than being deleted; the badge and the queue
  only count `pending` ones. That is why an inspection can show "2 entries" while everything
  is already synced.
- No duplicate order and no double charge appeared in any of the runs.

## Still open
- A true "kill the socket mid-response" needs a proxy that drops the response after the
  server commits; the replay above proves the server side, and the browser retry path is
  exercised, but the two have not been joined in one continuous run.
- The outbox has no upper bound on how long it keeps `sent` entries.
