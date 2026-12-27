# Running the cafe system as a local server on Windows

The app normally runs on Vercel with a Neon database. This document is the other
shape: one Windows PC in the cafe runs the app and PostgreSQL, and the till,
waiter, kitchen and customer display all talk to it over the local network. It
keeps working when the internet is down, because nothing on the sales path
leaves the machine.

Everything below is free. No card, no paid plan, no cloud account.

## 1. What has to be installed

| Software | Why | Size on disk | Notes |
| --- | --- | --- | --- |
| Node.js 22 LTS (MSI, x64) | runs the app | ~90 MB | nodejs.org, "LTS" button |
| PostgreSQL 16 (Windows installer) | the database | ~350 MB | enterprisedb.com, runs as a Windows service |
| This project folder | the app | ~600 MB after `npm ci` and `npm run build` | copy from GitHub or a USB stick |

Git is optional. Without it, download the project as a ZIP instead of cloning.

Nothing here needs a licence or a card. Docker and WSL2 are **not** used: they
would add a 3-4 GB install, need virtualization enabled in the BIOS, and
Docker Desktop only runs while a user is signed in, which is the wrong shape
for a machine that has to come back by itself after a power cut.

## 2. Install, in order

Run PowerShell as Administrator for steps 1-2, then a normal PowerShell for the
rest. One step at a time, in this order.

1. Install Node.js 22 LTS. Accept the defaults. Check: `node -v` prints `v22.x`.
2. Install PostgreSQL 16. Accept the defaults, and **write down the password you
   set for the `postgres` user**. Leave the port at 5432 and the locale at the
   default. The installer registers a Windows service that starts at boot.
3. Put the project folder somewhere stable, for example `C:\cafe\cafe-system`.
4. Open PowerShell in that folder.
5. Run the setup script:

   ```
   powershell -ExecutionPolicy Bypass -File scripts\local\setup-windows.ps1 -Seed -AutoStart
   ```

   It asks for the PostgreSQL password, writes `.env.local` with fresh secrets,
   installs packages, builds the app, creates the database and its tables,
   loads demo data, and registers the app to start at boot. Drop `-Seed` for an
   empty database, drop `-AutoStart` to start it by hand.
6. Start it: `node scripts\local\start.mjs`
7. Open `http://127.0.0.1:3000` in a browser.

Demo logins after `-Seed`: any demo user with the password in `SEED_PASSWORD`, and the
manager PIN in `SEED_MANAGER_PIN`. Both are environment values, never repository ones, and
they must be changed before the cafe uses it for real.

## 3. Is it actually working?

Three checks, cheapest first:

```
npm run local:preflight
```

Every line must say `[ok]`. It checks Node, the env file, the two secrets, the
build, the migrations folder, `pg_dump`, and free disk.

```
curl http://127.0.0.1:3000/api/health
```

Expect `{"ok":true,...}` with `"database":"reachable"` and a latency in single
digit milliseconds. That is a real round-trip to PostgreSQL, not a static page.

Then the human check: sign in, open the till, ring up one item, take cash, and
confirm the order appears in the cashier list and on the customer display. Stop
the server (Ctrl+C), start it again, and confirm the order is still there.

## 4. Starting and stopping

- Start: `node scripts\local\start.mjs`
- Stop: Ctrl+C in that window, or stop the `CafeSystem` scheduled task.
- On boot: the `CafeSystem` task starts the app at startup as SYSTEM, before
  anyone signs in. PostgreSQL starts as its own Windows service.

The start script applies any pending migrations before it starts the web server,
so an update cannot run against an old schema. If the database is not up yet it
waits up to 60 seconds and retries.

## 5. Reaching it from other devices in the cafe

By default the server listens on `127.0.0.1` only, which is this PC. To let the
till, waiter phones and the display connect over the cafe network:

1. In `.env.local`, set `HOST="0.0.0.0"` and restart.
2. Allow the port through the firewall once, in an Administrator PowerShell:

   ```
   New-NetFirewallRule -DisplayName "Cafe System" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow -Profile Private
   ```

3. Give the PC a fixed address: either a DHCP reservation on the router or a
   static IP. Then other devices use `http://<that-ip>:3000`.
4. Keep the network profile set to Private, and never expose port 3000 to the
   internet directly.

## 6. Backup

```
npm run local:backup
```

That writes `backups\cafe-YYYYMMDD-HHMMSS.dump` with `pg_dump`, then reads the
archive back with `pg_restore --list` and prints how many objects it found. A
dump that cannot be read is treated as a failed backup. Old dumps are pruned to
the newest 14 (`BACKUP_KEEP` in `.env.local`), and the newest is never deleted.

To back up automatically, register a second scheduled task that runs
`node scripts\local\backup.mjs` daily, for example at 03:00, with the project
folder as its working directory.

Copy the `backups` folder somewhere that is not this PC at least once a week: a
USB stick or a second machine. A backup that only exists on the disk that failed
is not a backup.

**RPO** with the daily task: up to 24 hours of sales can be lost if the disk
dies. Run the backup more often, or before closing, to shrink that.

## 7. Restore

Restoring overwrites the current database, so the script refuses to run without
`--yes`.

```
npm run local:restore -- backups\cafe-20260101-030000.dump --yes
```

It then prints row counts for organizations, branches, orders, order_items,
payments and audit_logs. Compare them with what you expect; the command exiting
0 is not the proof, the counts are.

To restore into a *separate* database first (recommended before touching the
live one), point `DATABASE_URL` at a scratch database for that command:

```
set DATABASE_URL=postgresql://postgres:PASSWORD@127.0.0.1:5432/cafe_restore_test
npm run local:restore -- backups\cafe-20260101-030000.dump --yes
```

**RTO**: about 10 minutes on this hardware - stop the app, restore the dump,
start the app, sign in and check today's orders.

## 8. What works without internet, and what does not

Works with the network cable out: staff sign-in, opening and closing shifts,
orders from the till and the waiter screen, kitchen and pickup screens, the
customer display, stock deduction, discounts, cash payments, the wallet and
loyalty balance for customers already known to this database, and shift reports.

Does not work without internet: WhatsApp and SMS messages (including customer
OTP codes, so customer sign-in by phone needs the internet), card and InstaPay
confirmations, Telegram alerts, and anything that reaches the public site from
outside the cafe.

The app makes no external request on the sales path. This was measured: the
server was restarted with every non-loopback connection blocked, and sign-in,
menu load, order creation, stock deduction and the cashier screen all completed
with zero blocked connection attempts and zero failed browser requests.

## 9. Limits of this setup

- One PC. If it dies, sales stop until the project folder and the latest dump
  are put on another machine. Keep both ready.
- No tunnel and no public domain in this document. Publishing the cafe site to
  the internet is a separate step and needs its own decision.
- No automatic failover, no replica, no UPS integration. A UPS that shuts the PC
  down cleanly is worth having; the app itself does not talk to one.
- Postgres is reachable only on `127.0.0.1` with this configuration. Do not
  change that; the app is the only thing that should talk to the database.
