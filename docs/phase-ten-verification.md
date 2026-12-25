# Phase Ten - payment provider boundary, and an honest limits page

## Payment provider interface
- `src/server/payments/provider.ts`: `PaymentProvider` with `createIntent`, `readIntent` and
  `refund`, a registry (`registerPaymentProvider`, `getPaymentProvider`,
  `listPaymentProviders`) and one adapter, the counter.
- The counter adapter never redirects: at the till the cashier records the payment and the
  order becomes PAID when payments cover the total, exactly as before. Nothing in the
  settlement path changed, so no existing behaviour regressed.
- `GET /api/payments/providers` lists what the build can settle and whether a provider
  redirects. It requires a signed-in session.
- `tests/unit/payment-providers.test.ts`: the counter adapter is registered and listed, an
  unregistered provider is refused, a second provider can register without disturbing the
  counter one, and a counter intent never redirects.
- No online provider is implemented and no network call exists in this file. Adding one is
  code plus a decision about taking money before the order is paid.

## README limits section rewritten
The old "known limits" list had drifted: it still claimed there was no login throttling, no
PIN reset and no CSV export, all of which exist. It now states what is actually true, in the
same order the spec asks for: audit tamper evidence and its exact boundary, retention without
a scheduler, order-level-only discounts, report coverage, the payment provider boundary,
browser printing versus ESC/POS, offline limits, image hosts, manager approval storage,
additive recipes, and what the people screens can and cannot do.

## Cashier now uses the shared adaptive poller
- The cashier screen was the last operational screen still on a plain 10-second
  `setInterval` that refetched the whole list. It now uses the same `createPoller` as the
  kitchen: incremental `since` cursor, exponential backoff on failure (5s doubling to 60s),
  and a pause while the tab is hidden.
- Pages are merged by order id instead of replacing the list, so a poll that returns only
  changed orders cannot drop the ones already on screen.
- `tests/unit/polling.test.ts` (4 tests, fake timers): the cursor is passed forward and empty
  pages are not reported; failures double the interval and a success resets it; a hidden tab
  waits the maximum interval without fetching; `stop()` ends polling.
- Live: the full smoke script still passes end to end (order, split payment, shift close,
  item status, restock, audit, outbox drain, bad-secret 403) and the cashier screen renders
  its open orders, discount block and totals in Arabic and English
  (`screens/ar-cashier-polling.png`, `screens/en-cashier-polling.png`).

## Test state
`npx tsc --noEmit` clean, `npx vitest run` 83/83 across 17 files, `npx next build` clean, and the end-to-end smoke script passes against the running build.

## Stock-usage reporting
- `branchReport` gained `stockUsage`: the top 20 inventory items by consumption in the window,
  computed from the append-only ledger (`ORDER_DEDUCTION` as consumed, `WASTAGE` as wasted),
  in thousandths of the item's unit.
- `/reports` shows the section with its own CSV export (`table=stock`), and the export returns
  `item,unit,consumed_milli,wastage_milli`. Live check returned Oat milk 1,200,000 (1.2 L) and
  Chicken breast 720,000 (720 g) for the seeded branch.
- The reports integration test now asserts the section is populated after a sale.
- Known nit: the unit column renders the enum in English lowercase (`millilitre`, `gram`) inside
  the Arabic screen. The numbers and layout are correct; the unit label needs a dictionary
  mapping, which is the next small fix on this screen.
