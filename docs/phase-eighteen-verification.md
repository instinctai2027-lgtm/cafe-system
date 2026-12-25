# Phase Eighteen - per-item discounts, ESC/POS receipts, and readable quantities

## Per-item discounts
"الشاي على حسابنا" is one line, not the whole bill.

- `order_items.discount_minor` (migration `0008_item_discounts.sql`), with the line-total check
  rewritten to `unit * quantity + modifiers - discount` and a check that the discount never
  exceeds the line.
- `src/server/services/item-discounts.ts`: `applyItemDiscount` and `removeItemDiscount`. Percent
  or fixed amount, computed server-side against the line; above 10 percent of the line needs a
  manager PIN verified against the branch; refused when the order is not sent, when the line
  belongs to another order, when the discount exceeds the line, and when the order is already
  paid beyond the new total.
- The order subtotal is recomputed as the sum of line totals; tax and service charge are left as
  snapshotted, exactly as the order-level discount does, so the receipt still matches what the
  customer was quoted.
- Audit: `order.item_discount_applied` and `order.item_discount_removed` carry before and after
  line and order totals plus the reason and approving manager.
- API: `POST`/`DELETE /api/orders/[orderId]/items/[itemId]/discount`.
- Cashier: the settle panel lists the order's lines with the net amount and the pre-discount
  amount struck through, a line can be selected, and the existing discount fields apply to it
  ("discount the selected item", "clear item discount").
- Reports: product mix reads line totals, so a discounted tea reports what was actually taken.
- `tests/integration/item-discounts.test.ts` (5 tests): one line discounted with the subtotal
  following and the other line untouched; over-line and missing-PIN refused, PIN accepted;
  audit entry written and removal restoring the subtotal; the stored line and the paid order's
  report both reflecting the net amount; waiter and wrong-order refusals.

## ESC/POS receipts, kept apart from browser printing
- `src/server/printing/escpos.ts` is a pure encoder: initialise, optional centred bold header,
  order number and time, one line per item with its discount, subtotal/discount/service/tax,
  bold total, paid, optional footer, feed and partial cut. Configurable 32 or 42 columns and an
  optional cut for printers without a cutter.
- `GET /api/orders/[orderId]/receipt/escpos` returns those bytes as
  `application/octet-stream` with a download filename, for a local print agent to hand to the
  device. It is a download, not a device write, because a serverless function cannot own a
  printer connection. The browser-print path is untouched and stays the default.
- Live: 427 bytes for a real order, starts with `ESC @`, ends with the cut command, contains the
  order number and the total, 401 without a session.
- `tests/unit/escpos.test.ts` (4 tests): init and cut, header/order/money lines present, cut can
  be skipped, every line stays inside the configured width.
- Honest limit, stated in the README: the bytes are UTF-8, and Arabic on ESC/POS depends on the
  printer's code page and firmware. A single-byte printer needs a transliteration step or the
  vendor's Arabic code page; that is not built.

## Quantities people can read
- `formatQuantity` prints what a person would say: 1,650,000 thousandths of a millilitre is
  "1.65 L", 720,000 thousandths of a gram is "720 g", 1,200,000 is "1.2 kg", and pieces stay
  pieces. Labels come from the dictionary, so Arabic reads "1.65 لتر".
- `tests/unit/format.test.ts` covers litres, kilos, pieces, zero and the Arabic labels.

## Test state
`npx tsc --noEmit` clean, `npx vitest run` 107/107 across 23 files, `npx next build` clean.
