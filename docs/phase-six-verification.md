# Phase Six - receipts and small back-office gaps

## Receipt identity per branch
- `branches.receipt_header` and `branches.receipt_footer` (migration
  `drizzle/0005_receipt_text.sql`), editable on `/admin/branches`.
- The cashier receipt prints the branch header at the top (falling back to the branch name)
  and the footer under the total. When a footer is set it replaces the generic thank-you
  line instead of printing both.
- API schemas for `POST /api/branches` and `PATCH /api/branches/[branchId]` accept both
  fields; the settings update is audited like every other branch change.
- `tests/integration/branches-admin.test.ts` gained a test that stores and reads both back.

## Small fixes in the same pass
- The people row now has a PIN field next to the password field, so a manager can reset an
  approval PIN without SQL (the service and API already supported it).
- The waiter composer's "repeat last order" and "clear" labels no longer run together in
  Arabic.

## Evidence
- `npx tsc --noEmit` clean, `npx vitest run` 67/67 across 14 files, `npx next build` clean.
- Screenshots `screens/ar-branches-admin.png` (receipt fields), `screens/en-branches-admin.png`,
  `screens/ar-receipt-discount.png` and `screens/en-receipt-discount.png` (branded receipt with
  the discount line).
- Migrations applied to the local `cms_dev` and `cms_test` only.

## Still open
- Audit log retention and tamper evidence.
- Per-item discounts.
- A person search on the people screen.
