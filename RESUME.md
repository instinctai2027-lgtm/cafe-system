# RESUME: Cafe System

Read this first. It is written for the next agent picking this up cold, and it assumes you
have nothing but this archive.

## What this is

A café management system for a small chain, built to Eyad's spec: one organisation, several
branches, staff screens in Arabic first with an English switch on every screen, receipts in
Latin script. Everything runs locally and it is also deployed on free tiers.

- Source, tests, migrations, docs and the full local git history are in this archive under
  `cafe-system/`. The git history is the record of how it got here: 5+ commits, newest first.
- The working copy the previous agent built in was `/tmp/cms`, which is byte-identical to
  `cafe-system/` apart from `node_modules`. Use `cafe-system/`.

## Deployed, and where

| Thing | Value |
| --- | --- |
| Vercel project | `cafe-system`, team `instinctai2027-lgtm` (Hobby) |
| Vercel project id | `prj_ibs2QT4M659v4egeWZNtET4wcAry` |
| Function region | `fra1` (Frankfurt), pinned in `vercel.json` and in the project setting |
| Neon project | `cafe-system`, org `org-wispy-union-75599895`, AWS eu-central-1 (Frankfurt) |
| Neon database | `neondb`, branch `production`, pooled connection |
| Migrations | `0000` through `0009` applied to that database |
| Demo tenant | seeded (organisation, 2 branches, menu, 8 staff, tables, QR + kiosk tokens) |

Connection strings are deliberately not in this file. Get the pooled string from the Neon
console (project `cafe-system`) or from the Vercel project's `DATABASE_URL` environment
variable.

### URLs, and the trap

- **Public, no login wall: https://cafe-system-gold.vercel.app** — this is the production
  alias and the URL to give anyone. Verified unauthenticated: `/login` returns 200 with the
  Arabic sign-in page, `/` 307s to `/login`.
- **Protected: https://cafe-system-instinctai2027-lgtm.vercel.app** — the team-scoped alias,
  302s to `vercel.com/sso-api` for anyone without a Vercel session. Do not hand this one
  out; it was handed out once by mistake and the user hit a login wall.
- The `-gold` suffix exists because plain `cafe-system.vercel.app` was already taken.

## Demo logins

All five share one demo password, and there is one manager PIN (needed for a discount above
10 percent and for cancelling a sent order). Neither value is written down here: this
repository is public. They are set by the seed script, which reads them from
`SEED_PASSWORD` and `SEED_MANAGER_PIN` in the environment.

- `manager.maadi@demo.local` — branch manager
- `cashier.maadi@demo.local` — cashier
- `waiter.maadi@demo.local` — waiter
- `kitchen.maadi@demo.local` — kitchen and bar display
- `admin@demo.local` — organisation admin

## Run it locally

```bash
cp .env.example .env      # set DATABASE_URL and SESSION_SECRET
npm install
npm run db:migrate
npm run db:seed
npm run dev               # http://localhost:3000
```

Postgres 15+. `npm run db:seed` refuses a hosted database unless `SEED_ALLOW_PRODUCTION=true`.

## What is proven, and the command that proves it

Run these from the project root with a local Postgres on `DATABASE_URL` and `TEST_DATABASE_URL`.

| Claim | Command |
| --- | --- |
| 117 tests pass across 24 files | `npx vitest run` |
| Types are clean | `npx tsc --noEmit` |
| Production build compiles | `npx next build` |
| Whole flow works on a virgin database | `npx next start -p 3100` then `node scripts/smoke.mjs` |
| One-time code spends once, standing code repeats, cashier cannot create codes | `npx vitest run tests/integration/discount-codes.test.ts` |
| A table frees on paid, cancelled and voided, and stays busy on a part payment | `npx vitest run tests/integration/table-release.test.ts` |
| Offline queue replays without double-charging | `node scripts/offline-proof.mjs`, `node scripts/replay-proof.mjs` |
| Audit chain verifies, and a rewritten row is caught | `npx tsx scripts/verify-audit-chain.ts <admin email>` or `GET /api/audit/verify` |
| Reports, stock usage, CSV export | `node scripts/csv-check.mjs`, `node scripts/stock-check.mjs` |
| Item and order discounts, with the PIN threshold | `node scripts/discount-check.mjs`, `node scripts/item-discount-check.mjs` |
| ESC/POS receipt bytes | `node scripts/escpos-check.mjs` |
| Performance, deployed | `BASE=https://cafe-system-gold.vercel.app node scripts/perf.mjs` |

Screenshots of every screen live in the previous agent's `/downloads/screens/` and are not in
this archive; every script above regenerates its own.

## Measured performance

Warm TTFB, median of four samples, same session, deployed app:

| Route | before (functions in iad1) | after (functions in fra1) |
| --- | --- | --- |
| `/waiter` | 595 ms | 240 ms |
| `/cashier` | 793 ms | 235 ms |
| `/reports` | 964 ms | 241 ms |

The single cause was the function region: `iad1` (Washington) against a Frankfurt database.
Nothing else changed. DNS and TLS together were under 60 ms.

## Open, in the order I would take them

1. **Cold-visit measurement.** Not yet taken. Neon free suspends after a few minutes idle, so
   the first visit after a quiet spell pays a cold start on both the function and the
   database. Measure it first thing, then decide whether anything is worth doing about it.
2. **Audit anchor.** The hash chain detects a rewritten row, but an attacker with database
   credentials can recompute the whole chain. The honest fix is anchoring a periodic chain
   digest somewhere the database cannot rewrite, which needs a decision about where.
3. **Online payment provider.** Deliberately not built. It is the one item that could cost
   money, so it needs Eyad's decision before any code.
4. **The private repository is empty.** `https://github.com/instinctai2027-lgtm/cafe-system`
   exists, private, with no commits. No saved token can push to it: the main fine-grained PAT
   cannot create repositories at all (403 "Resource not accessible by personal access
   token"), and the other token could create the repo but has Contents write only on its own
   selected repos (403 "Write access to repository not granted"). Widening the token is
   Eyad's to do; do not try another account, and do not ask him to paste a token in chat.
   Meanwhile the deployment was made from local source with the Vercel CLI, so the site is
   not linked to the repository and does not auto-deploy.

## Traps a fresh agent will get wrong

- **The protected alias.** See above. Give `cafe-system-gold.vercel.app` only.
- **The workspace git remote is managed.** `git remote add/remove` is blocked in the shell.
  Push with an explicit URL if you ever have a token that works.
- **Do not touch Vercel Authentication or any security setting.** Eyad forbade it; the
  public production alias is how he gets in, not a protection change.
- **`drizzle-kit migrate` can fail silently.** It exits 0 after printing a spinner even when
  a statement failed. After any migration, verify with a query on
  `information_schema.tables`; the previous agent lost time to exactly this.
- **A foreign key needs a unique index on the referenced columns.** `discount_code_redemptions`
  initially referenced `(tenant_id, id)` on `discount_codes` before that pair was unique, and
  Postgres refused it. Check the referenced pair is unique before writing a composite FK.
- **The seed reset must delete the newest tables first.** `resetDemoData` in
  `src/db/seed-data.ts` deletes in dependency order; a new table with a foreign key to
  `organizations` must be added there or every integration test fails on teardown with
  "Failed query: delete from organizations".
- **The waiter composer needs its Add button.** Tapping a product opens a modifier sheet; the
  item only enters the cart when `أضف` (Add) is pressed. A scripted click that stops at the
  product card looks exactly like a broken send: the order stays empty, the send button is
  disabled, and "All sent" is just the empty-queue badge. The previous agent reported a
  deployed bug that did not exist because of this.
- **Arabic labels in scripts.** Puppeteer selectors matching Arabic text are brittle in this
  app; drive writes through the API with a real session when the point is behaviour, and take
  screenshots for the visual claim.
- **Numbers are integers.** Money is minor units, ingredient quantities are thousandths.
  Never introduce a float; `formatQuantity` prints 1650 ml as 1.65 L.
- **After any behaviour change, update the README limits section in the same commit.** The
  previous agent's rule, and the reason the docs can be trusted.

## Where the detail lives

- `README.md` — the full manual: screens, permissions, deployment, known limits.
- `docs/deploy-runbook.md` — the exact deploy steps, env vars by name, region pin, rollback.
- `docs/handover.md` — the owner-facing one-pager.
- `docs/phase-*.md` — what each phase built, what was proven, what was still missing.
- `scripts/` — every proof listed above, each self-contained and runnable.
