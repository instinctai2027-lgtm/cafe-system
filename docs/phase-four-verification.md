# Phase Four - back office people management

## What this slice adds
Staff can be onboarded from the product instead of through SQL.

- `createPerson` (`src/server/services/users-admin.ts`): email, full name, temporary
  password, role and branch. Refuses a duplicate email (case-insensitive), a password
  under 10 characters, a malformed PIN, a platform-admin role, and a branch the actor
  cannot reach. Hashes with scrypt (`hashSecret`) before the row is written.
- `setPersonRole`: replaces the person's role assignment and records the previous one.
- `setPersonActive`: activates or deactivates a person; refuses self-deactivation.
- Every write runs in a transaction with an audit entry (`user.create`,
  `user.role_change`, `user.activate`, `user.deactivate`).
- API: `GET/POST /api/admin/people`, `PATCH /api/admin/people/[userId]`.
- UI: `/admin/people` has an add-person form and per-row role/branch and
  activate/deactivate controls, Arabic and English.

## Evidence
- `tests/integration/people-admin.test.ts`: 5 tests (create + list, duplicate/weak
  password/platform role refused, role change with audit entry, deactivate + self
  deactivation refused, non-admin refused).
- Live check against the running build: create `201`, duplicate `409`, role change `200`,
  directory shows the new role and branch; screenshots `screens/ar-people-admin.png` and
  `screens/en-people-admin.png`, console errors empty.
- `npx tsc --noEmit` clean, `npx vitest run` 50/50 passing, `npx next build` clean.

## Second slice
- `resetPersonSecret`: a manager can set a new password (and PIN) for anyone in the tenant;
  the person's existing sessions are deleted in the same transaction, so a reset actually
  signs them out. Refuses a weak password, a malformed PIN, an empty change and any
  platform administrator. Audited as `user.secret_reset` with only the field names.
- The per-row role and branch pickers now open on the person's current assignment instead
  of always showing Waiter / first branch.
- `tests/integration/people-admin.test.ts` is 7 tests; the new two cover the password and
  PIN replacement (verified with `verifySecret`), the session purge, and the refusals.
- Test state after this slice: `npx tsc --noEmit` clean, `npx vitest run` 52/52 passing,
  `npx next build` clean, screenshots `screens/ar-people-admin.png` and
  `screens/en-people-admin.png`.

## Third slice
- CSV export: `GET /api/reports/export?branch=&days=&table=daily|products|payments|shifts`
  returns `text/csv` with a download filename, amounts as integer minor units. Requires
  `report:read` and branch access; an anonymous request gets 401. Each report section on
  `/reports` has an export button at the end of its header.
- The people row controls are now two fixed lines (role and branch, then password and
  status) so a long name and branch name no longer wrap the row raggedly.
- Arabic timestamps use Latin digits (`ar-EG-u-nu-latn`) so they match the prices and
  order numbers instead of mixing Arabic-Indic digits into the same line.

## Fourth slice - branches
- `createBranch` / `updateBranchSettings` in `src/server/services/branches.ts`, with
  `GET/POST /api/branches` and `PATCH /api/branches/[branchId]`.
- A branch code is normalised to capitals and unique per tenant; currency must be three
  letters, the time zone must be one the runtime knows, and tax and service charge are
  basis points between 0 and 100 percent.
- Whoever opens a branch is assigned to it and gets their admin role copied onto it in the
  same transaction. Without that, the new branch was invisible to its creator on the next
  page load and every edit to it was refused - the live check caught exactly that before
  the fix.
- `/admin/branches` lists every branch with its settings inline, plus an add-branch form
  and an open/close action; the admin screen links to it. Header now dedupes a person's
  repeated role codes.
- `tests/integration/branches-admin.test.ts`: 5 tests (create and list plus the creator's
  access, duplicate code / bad currency / impossible tax refused, settings update audited
  with before and after values, a manager blocked from another branch, close and reopen).
- Live check: create `201`, duplicate `409`, settings update `200`, the list reflects the
  new values, anonymous access refused. Screenshots `screens/ar-branches-admin.png` and
  `screens/en-branches-admin.png`.
- Test state: `npx tsc --noEmit` clean, `npx vitest run` 57/57 across 12 files,
  `npx next build` clean.

## Still open
- PIN reset has a service and API path but no field in the row yet (password only).
- Receipt header and footer text per branch, and the kiosk token, are not editable yet.
- Audit log retention and tamper evidence.
