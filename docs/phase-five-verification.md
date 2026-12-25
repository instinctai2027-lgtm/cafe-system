# Phase Five - discounts

The last money-affecting requirement in the brief that had no implementation:
"Apply authorized discounts with an audit trail."

## What exists now
- `order_discounts` (migration `drizzle/0004_order_discounts.sql`): one live discount per
  order, storing what was asked for (percentage in basis points or a fixed amount), what was
  actually taken off, the reason, who applied it and which manager approved it.
- `src/server/services/discounts.ts`: `applyOrderDiscount` and `removeOrderDiscount`.
  The amount is always computed on the server from the order's own subtotal; a client only
  sends the percentage or the requested amount. Totals are rewritten in the same
  transaction, so `orders_total_consistent` keeps holding.
- Rules: only a sent order (SUBMITTED to SERVED) can take a discount; a discount cannot
  exceed the subtotal; anything above 10 percent of the subtotal needs a manager PIN
  verified against the branch (`verifyManagerPin`); an order already paid beyond the new
  total is refused rather than silently under-charged; removal needs the same PIN when the
  discount was above the threshold.
- Permissions: new `order:discount`, granted to managers, cashiers and platform admins, not
  to waiters or baristas.
- Audit: `order.discount_applied` and `order.discount_removed` carry before and after totals,
  the reason and the approving manager, in the same transaction as the change.
- API: `POST /api/orders/[orderId]/discount`, `DELETE /api/orders/[orderId]/discount`.
- Cashier UI: a discount block in the settle panel (percent or amount, reason, manager PIN,
  apply and remove) with the discount shown in the totals and on the printed receipt, in
  Arabic and English.

## Evidence
- `tests/integration/discounts.test.ts`: 6 tests - percentage math and consistent totals, a
  fixed amount that replaces an earlier one, PIN required above ten percent with the
  approving manager recorded, oversized discount and wrong PIN refused, paid order refused,
  removal restoring the original total, waiter and draft order refused.
- Live against the running build: 5 percent returned 201, 20 percent without a PIN returned
  403 `MANAGER_APPROVAL_REQUIRED`, the same with the demo manager PIN returned 201.
- Screenshots `screens/ar-cashier-discount.png`, `screens/en-cashier-discount.png`,
  `screens/ar-receipt-discount.png`: the receipt prints subtotal, discount and total.
- `npx tsc --noEmit` clean, `npx vitest run` 63/63 across 13 files, `npx next build` clean.

## Repeat the last order
- `src/server/services/last-order.ts` and `GET /api/orders/last?branchId=`: the signed-in
  person's most recent non-draft, non-cancelled order in that branch, with product,
  quantity, modifier ids and notes.
- The waiter composer shows a "repeat last order" action. It rebuilds the cart from the live
  menu, so prices are today's, an 86'd or unavailable product is skipped rather than
  re-sold, and the banner says how many lines went in and how many were skipped. Customer
  QR and kiosk screens never see the action because they do not pass a branch.
- `tests/integration/last-order.test.ts`: 3 tests - lines come back with modifiers, a person
  with no order in the branch gets null, another branch is refused.
- Screenshots `screens/ar-waiter-repeat.png` and `screens/en-waiter-repeat.png`.
- Test state: 66/66 across 14 files, `npx tsc --noEmit` clean, `npx next build` clean.

## Still open
- Discounts are order-level only; per-item discounts are not built.
- A discount does not survive a refund-driven recalculation review: refunds still work off
  the paid amount, which is correct, but there is no "re-open the discount" flow.
