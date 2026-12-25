# Deploy runbook: Cafe System

Everything here is prepared, nothing has been executed. No repository has been created, no
code has been pushed, and Vercel and Neon have not been touched. Each numbered step is a
separate go-ahead, and step 1 is the only one that has to come before the rest.

Names used throughout: product **Cafe System**, repository **cafe-system**, GitHub owner
**instinctai2027-lgtm**, production branch **main**.

## Step 0: what the machine already proves

Before anything is deployed, these pass locally on the exact tree that would be pushed:

```
npm ci
npm run typecheck
npm run test          # 107 tests
npm run build
```

Also proven on a throwaway database: `npm run db:migrate` then `npm run db:seed` then
`node scripts/smoke.mjs` runs the whole flow end to end from an empty database.

## Step 1: the repository

1. On GitHub, under `instinctai2027-lgtm`, create a repository named `cafe-system`.
   Private, and **empty**: no README, no .gitignore, no licence, so the first push has
   nothing to conflict with.
2. From the local working copy:

   ```
   git remote add origin git@github.com:instinctai2027-lgtm/cafe-system.git
   git branch -M main
   git push -u origin main
   ```

   The local history already exists (three commits at the time of writing). Nothing is
   pushed until this step is run, and the remote is the only thing that leaves the machine.

## Step 2: the database (Neon)

1. Create a Neon project named `cafe-system`. Postgres 16 or newer. Pick the region closest
   to the shops; for Cairo that is a European region (`eu-central-1`, Frankfurt).
2. Copy the **pooled** connection string (the host ending in `-pooler`). It carries
   `sslmode=require`. Keep it out of every file in the repository.
3. Apply the schema once, from a machine, not from Vercel:

   ```
   DATABASE_URL='<pooled connection string>' npm run db:migrate
   ```

   Migrations are forward-only: `drizzle/0000` through `0008`. There are no down
   migrations, so a rollback of the schema means restoring a Neon branch or a backup.
4. Do **not** run `npm run db:seed` against this database. The seed refuses to run when
   `NODE_ENV=production` unless `SEED_ALLOW_PRODUCTION=true`, and demo data in a live
   database is a decision, not a step: it creates a demo organisation, demo staff logins
   that all share one password, and a demo menu.

## Step 3: the app (Vercel)

1. Import the `cafe-system` repository as a new Vercel project. Framework preset: Next.js.
   Root directory: the repository root. Build command `npm run build`, install command
   `npm install`, output: leave the default. Node.js 20 LTS or newer.
2. Environment variables, **by name only** (values are set in the Vercel dashboard, never in
   the repository):

   | Variable | Scope | What it is |
   | --- | --- | --- |
   | `DATABASE_URL` | Production, Preview | Neon pooled connection string |
   | `SESSION_SECRET` | Production, Preview | 32+ random bytes, base64 (`openssl rand -base64 48`) |
   | `INTERNAL_JOB_SECRET` | Production, Preview | shared secret for the internal job endpoints |
   | `WEBHOOK_TIMEOUT_MS` | Production, Preview | `5000` is the default |
   | `WEBHOOK_MAX_ATTEMPTS` | Production, Preview | `8` is the default |
   | `MENU_IMAGE_HOSTS` | Production, Preview | optional, comma-separated image hostnames |
   | `DATABASE_DRIVER` | Production, Preview | optional; `neon` forces the serverless driver, empty auto-detects |

   QR and kiosk links are built from the request's own origin at runtime, so no env var carries
   the base URL: the same build serves a preview URL and the live domain correctly.

   `MENU_IMAGE_HOSTS` is read when `next.config.ts` is evaluated, which is build time, so it
   has to be present before the first build, not added afterwards. The same variable drives
   both the image allow-list and the content security policy, so a host cannot render-block
   itself.

3. Function region: **fra1 (Frankfurt)**, next to the Neon database. Vercel defaults new
   projects to `iad1` (Washington), which puts an ocean between every query and the
   database: measured on this project, moving to `fra1` took TTFB from 595-964 ms down to
   225-241 ms on the same routes with nothing else changed. `vercel.json` pins it, and the
   project setting must match.

4. Deploy. The first build is the real test of the env vars: a missing `DATABASE_URL` or
   `SESSION_SECRET` fails the build rather than limping along.

## Step 4: the background jobs

1. Schedule `POST /api/internal/outbox/drain` every minute, with the header
   `x-internal-secret: <INTERNAL_JOB_SECRET>`. Vercel Cron or any external pinger works; the
   endpoint is idempotent and safe to call when there is nothing to do.
2. Schedule the audit check once a day: `npx tsx scripts/verify-audit-chain.ts <admin email>`
   from a machine with `DATABASE_URL` set, or `GET /api/audit/verify` with a manager session.
   It exits non-zero, or returns a failing verdict, when a row has been rewritten.

## Step 5: first-run checks on the deployed URL

1. `/login` loads, the Arabic layout is right to left, the English switch works.
2. Sign in as a manager. Open `/admin/audit`: the chain verdict reads valid.
3. Place one order end to end: waiter submits, kitchen sees it, cashier settles it, receipt
   previews and prints.
4. `/reports` shows that order.
5. Confirm the outbox drain returns 200 with the secret and 401 without it.

## Rolling back

Vercel keeps every deployment: promoting the previous one is instant and needs no database
change. The database is the part that does not roll back on its own, because the migrations
are forward-only; restoring a Neon branch is the way back.

## Free-tier limits, stated plainly

Vercel's Hobby plan is for non-commercial use, so a commercial shop needs a paid plan.
Neon's free database sleeps when idle; the first request after a pause is slower and the
serverless driver reconnects on its own. Nothing in this build needs a paid service, a
persistent worker or any extra infrastructure to run.
