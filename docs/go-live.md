# Going live: from the demo tenant to a real cafe

A sequence, in order. Each step says what it does and how you know it worked. Nothing here
has been run against the live database; the commands are the ones in this repository, run
from the project root with `DATABASE_URL` pointing at the Neon production branch.

## 0. What the demo leaves behind

The seeded database carries one organisation, `demo-cafe-group`, with:

- 8 users, all sharing the demo password from `SEED_PASSWORD`, with the manager PIN from
  `SEED_MANAGER_PIN` (neither value belongs in this repository)
- 2 branches, a menu with recipes and stock, 11 tables with printed QR tokens, one kiosk token
- sample orders, payments, shifts and an audit chain

All of it is deletable, and the delete path is the one the seed reset already uses.

## 1. Create the real organisation

```bash
TENANT_ALLOW_PRODUCTION=true npm run tenant:create -- \
  --org-name "Costa Maadi" --slug costa-maadi \
  --branch "Maadi" --admin-email owner@example.com --admin-name "Owner Name" \
  --service-bp 500 --tax-bp 0 --tables 8
```

It prints the new organisation, branch and admin IDs, and a **generated password once**.
Write it down before the terminal scrolls: it is not stored anywhere in clear and the script
will not print it again. If it is lost, set a new one from `/admin/people`.

**Worked when:** the command prints an organisation ID and a password, and no error about a
slug or email already existing.

## 2. Sign in as the new admin and make it real

Sign in at the public URL with that email and password. Then, in order:

1. `/admin` — add the menu (categories, products, prices, recipes).
2. `/admin/branches` — check the branch name, currency, timezone, service charge and tax.
3. `/admin/people` — add the manager, cashiers, waiters and kitchen staff. Each gets their
   own account; nobody shares a password.
4. The branch's tables — print the QR codes from the table list and stick them on the tables.

**Worked when:** you can take an order on the waiter screen, it reaches the kitchen screen,
and the cashier can settle it.

## 3. Rotate the session secret

In the Vercel project settings, replace `SESSION_SECRET` with a new random value
(`openssl rand -base64 48`) and redeploy. This invalidates every session that was created
while the demo was live, including any the demo accounts still hold.

**Worked when:** the app asks you to sign in again.

## 4. Turn on the alarm before the first customer

In Vercel, set `HEALTH_TOKEN` to a random string, and either `TELEGRAM_BOT_TOKEN` +
`TELEGRAM_CHAT_ID`, or the five `ALERT_SMTP_*` variables plus `ALERT_EMAIL_TO`. Then create a
free external monitor that requests, every five minutes:

```
https://<your-domain>/api/health/report?token=<HEALTH_TOKEN>
```

That monitor is also the alarm for the case the app cannot report: if the URL stops
answering, the monitor says so.

**Worked when:** a manual request returns `{"status":"ok",...}` with five checks, and the
monitor's first check shows green.

## 5. Remove the demo tenant

Dry run first — it prints exactly what it would delete and what it would keep, and deletes
nothing:

```bash
TENANT_ALLOW_PRODUCTION=true npm run tenant:purge -- --keep costa-maadi --purge demo-cafe-group
```

Then, if the counts and the slugs are right, run the same command with the confirmation:

```bash
TENANT_ALLOW_PRODUCTION=true npm run tenant:purge -- \
  --keep costa-maadi --purge demo-cafe-group --confirm demo-cafe-group
```

It refuses without `--keep` naming an organisation that exists, refuses if `--keep` and
`--purge` are the same, refuses a `--confirm` that does not match, and prints the counts of
both organisations after the delete.

**Worked when:** it prints `0 users, 0 branches, 0 orders, 0 products, 0 tables` for
`demo-cafe-group` and unchanged counts for your organisation, and `select slug from
organizations` returns one row.

## 6. Check the door

- The public URL still opens with no Vercel login, and `/` sends you to `/login`.
- `manager.maadi@demo.local` with the demo password is refused once the seed is removed.
- The floor is empty of demo tables, and the old QR and kiosk tokens return the "invalid
  code" page.

## What is still missing

- **Forced password change on first sign-in does not exist.** The first admin keeps the
  password the script generated until someone changes it from `/admin/people`. Adding it
  needs a `must_change_password` column, a gate in the session lookup, a change-password
  page and endpoint, and tests: small, but it is a schema change and a deploy.
- **There is no screen for creating an organisation**, only the script above.
- **No backup drill has been run** against the production database.
