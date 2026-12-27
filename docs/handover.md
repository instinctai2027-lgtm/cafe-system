# Cafe System: what it does today

This is one page. The long version is the README and the `docs/phase-*` files; you should
not need them to decide anything.

## A day with it

A customer sits down, scans the QR card on the table and sees your menu in Arabic, with
English one tap away. Their order appears on the kitchen screen with a time on it. A
waiter can take the same order on a tablet, and if the café's wifi drops mid-order the
order waits on the tablet and goes through when the network comes back, once, without
duplicating itself.

At the counter the cashier finds the open order, takes payment by card, cash or wallet,
splits it if two people are paying, and hands over a printed receipt. If something is on
the house, they discount the whole order or one item and write why; anything bigger than
10 percent needs your manager PIN, and every discount is recorded with who gave it.

At the end of the shift the cashier closes the till and gets a Z-report. You open reports
and see the day's sales, what sold most, how people paid, what stock the kitchen used, and
how the shifts went, and you can export any of it as a spreadsheet. Stock counts itself
down from the recipes, so you see that you have 1.8 litres of milk, not "1650".

Every change anyone makes is in an audit log you can check. The check tells you plainly
whether the record is intact or whether someone has rewritten history behind your back.

Staff screens open in Arabic. Receipts print in Latin letters and numbers, the way the
paper needs them.

## Starting it on your machine

Three steps, once the code is on the machine and Postgres is running:

```
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

Then open `http://localhost:3000`. The demo logins are in the README; they all use the
the same demo password, and one manager PIN. Both come from the seed script's environment
(`SEED_PASSWORD`, `SEED_MANAGER_PIN`) and are not written down in this repository.

## Not built, and why

- **Card payments online.** The counter takes payments; a provider that charges cards
  needs your decision first, and it is the one piece that costs money to switch on.
- **A live site.** Nothing is deployed, and getting it live is a decision for you.
- **Arabic on the thermal printer.** The printer data is ready, but Arabic needs a printer
  with the right code page, and which printer you buy is not decided.

## The honest numbers

107 automated tests, a production build that compiles clean, and every database migration
rehearsed from an empty database. Proven in a real browser: the offline retry, the audit
check, the receipts, the Arabic layout. Not proven: a real printer, a real deployment, and
a busy Saturday in a real shop.
