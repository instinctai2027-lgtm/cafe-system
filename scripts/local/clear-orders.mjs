#!/usr/bin/env node
/**
 * Wipes orders and everything that belongs to them, and nothing else.
 *
 * Written for the test database a cafe keeps on its own machine: after a day of
 * trying things, the kitchen and bar boards are full of tickets nobody is going
 * to make, and the manager wants them gone before the real service starts.
 *
 * What it deletes, in this order (foreign keys point this way):
 *   payments -> order_items -> order_discounts -> discount_code_redemptions
 *   -> display_state -> orders
 *
 * What it never deletes:
 *   users, roles, branches, tables, menu, modifiers, recipes, inventory items,
 *   settings, discounts, shifts, expenses, customers, loyalty and wallet rows.
 *
 * The two append-only tables:
 *   inventory_ledger - the stock history is kept. The rows that pointed at a
 *     deleted order are detached (`order_id = NULL`) inside the transaction,
 *     using the documented `app.allow_ledger_mutation` escape hatch, so the
 *     balance history still adds up and nothing pretends stock moved twice.
 *   audit_logs - left exactly as it is. The trail of what happened keeps its
 *     rows; it has no foreign key to orders, so nothing forces a delete.
 *
 * Usage:
 *   npm run db:clear-orders              # dry run: counts only
 *   npm run db:clear-orders -- --yes     # actually delete
 *   npm run db:clear-orders -- --yes --branch <uuid>
 *   npm run db:clear-orders -- --yes --tenant <uuid>
 *
 * Safety:
 *   - refuses to run against anything that is not this machine (localhost,
 *     127.0.0.1, ::1) or under NODE_ENV=production;
 *   - asks for confirmation unless --yes is given;
 *   - one transaction: a failure leaves the database exactly as it was.
 */
import pg from 'pg';
import { createInterface } from 'node:readline/promises';
import { loadEnv, requireEnv, redact } from './env.mjs';

loadEnv();
const databaseUrl = requireEnv('DATABASE_URL');
const parsed = new URL(databaseUrl);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

if (!LOCAL_HOSTS.has(parsed.hostname)) {
  console.error(
    `\n[refused] DATABASE_URL points at "${parsed.hostname}", which is not this machine.\n` +
      'This script only clears a local database. Nothing was deleted.\n',
  );
  process.exit(1);
}
if (process.env.NODE_ENV === 'production') {
  console.error('\n[refused] NODE_ENV=production. Nothing was deleted.\n');
  process.exit(1);
}

const argv = process.argv.slice(2);
const confirmed = argv.includes('--yes') || argv.includes('-y');
const flag = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const branchId = flag('--branch');
const tenantId = flag('--tenant');

const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();

/** The same filter for every statement, so one run cannot straddle two scopes. */
function scope(alias) {
  const clauses = [];
  const values = [];
  if (branchId) {
    values.push(branchId);
    clauses.push(`${alias}.branch_id = $${values.length}`);
  }
  if (tenantId) {
    values.push(tenantId);
    clauses.push(`${alias}.tenant_id = $${values.length}`);
  }
  return { where: clauses.length ? `where ${clauses.join(' and ')}` : '', values };
}

try {
  const orders = scope('o');
  const { rows: orderRows } = await client.query(
    `select o.id, o.tenant_id, o.branch_id from orders o ${orders.where}`,
    orders.values,
  );
  const ids = orderRows.map((row) => row.id);

  console.log(`\nDatabase : ${redact(databaseUrl)}`);
  console.log(`Scope    : ${branchId ? `branch ${branchId}` : tenantId ? `tenant ${tenantId}` : 'every branch in this database'}`);
  console.log(`Orders   : ${ids.length}`);

  const counts = async (sql, params) => Number((await client.query(sql, params)).rows[0]?.count ?? 0);
  const summary = {
    payments: await counts('select count(*)::int as count from payments where order_id = any($1::uuid[])', [ids]),
    orderItems: await counts('select count(*)::int as count from order_items where order_id = any($1::uuid[])', [ids]),
    orderDiscounts: await counts('select count(*)::int as count from order_discounts where order_id = any($1::uuid[])', [ids]),
    codeRedemptions: await counts(
      'select count(*)::int as count from discount_code_redemptions where order_id = any($1::uuid[])',
      [ids],
    ),
    displayState: await counts('select count(*)::int as count from display_state where order_id = any($1::uuid[])', [ids]),
    ledgerRows: await counts('select count(*)::int as count from inventory_ledger where order_id = any($1::uuid[])', [ids]),
    auditRows: await counts('select count(*)::int as count from audit_logs where entity_id = any($1::text[])', [ids]),
    loyaltyRows: await counts('select count(*)::int as count from loyalty_transactions where order_id = any($1::uuid[])', [ids]),
    walletRows: await counts('select count(*)::int as count from wallet_transactions where order_id = any($1::uuid[])', [ids]),
  };

  const { rows: openShifts } = await client.query(
    `select s.id, s.opened_at, u.full_name
       from shifts s left join users u on u.id = s.cashier_user_id
      where s.closed_at is null
      order by s.opened_at`,
  );

  console.log('\nTo delete');
  console.log(`  payments                    ${summary.payments}`);
  console.log(`  order_items                 ${summary.orderItems}`);
  console.log(`  order_discounts             ${summary.orderDiscounts}`);
  console.log(`  discount_code_redemptions   ${summary.codeRedemptions}`);
  console.log(`  display_state               ${summary.displayState}`);
  console.log(`  orders                      ${ids.length}`);
  console.log('\nKept, as designed');
  console.log(`  inventory_ledger            ${summary.ledgerRows} rows detached (order_id set to null), history kept`);
  console.log(`  audit_logs                  ${summary.auditRows} rows left untouched`);
  console.log(`  loyalty_transactions        ${summary.loyaltyRows} rows left untouched`);
  console.log(`  wallet_transactions         ${summary.walletRows} rows left untouched`);
  console.log('  users, branches, menu, tables, inventory items, settings, discounts, shifts, expenses: untouched');

  if (openShifts.length > 0) {
    console.log('\n[note] These shifts are still open. Deleting their orders changes their expected cash,');
    console.log('       so close them first if the drawer count has to mean anything:');
    for (const shift of openShifts) {
      console.log(`  shift ${shift.id} · ${shift.full_name ?? 'unknown cashier'} · opened ${shift.opened_at.toISOString()}`);
    }
  }

  if (ids.length === 0) {
    console.log('\nNothing to delete.\n');
    process.exitCode = 0;
  } else if (!confirmed) {
    const interactive = process.stdin.isTTY;
    let proceed = false;
    if (interactive) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question(`\nDelete ${ids.length} order(s) and the rows above? Type "yes" to continue: `);
      rl.close();
      proceed = answer.trim().toLowerCase() === 'yes';
    }
    if (!proceed) {
      console.log('\nDry run. Nothing was deleted. Run again with --yes to delete.\n');
      process.exitCode = 0;
    } else {
      await run();
    }
  } else {
    await run();
  }

  async function run() {
    await client.query('begin');
    try {
      // The ledger trigger allows maintenance writes only inside a session that
      // asks for them; the application never sets this, and neither does a
      // normal request. Detaching keeps every balance and every row.
      await client.query("set local app.allow_ledger_mutation = 'on'");
      const detached = await client.query(
        'update inventory_ledger set order_id = null where order_id = any($1::uuid[])',
        [ids],
      );
      const payments = await client.query('delete from payments where order_id = any($1::uuid[])', [ids]);
      const items = await client.query('delete from order_items where order_id = any($1::uuid[])', [ids]);
      const discounts = await client.query('delete from order_discounts where order_id = any($1::uuid[])', [ids]);
      const codes = await client.query('delete from discount_code_redemptions where order_id = any($1::uuid[])', [ids]);
      const display = await client.query('delete from display_state where order_id = any($1::uuid[])', [ids]);
      const deleted = await client.query('delete from orders where id = any($1::uuid[])', [ids]);
      await client.query('commit');

      console.log('\nDeleted');
      console.log(`  orders                      ${deleted.rowCount}`);
      console.log(`  order_items                 ${items.rowCount}`);
      console.log(`  payments                    ${payments.rowCount}`);
      console.log(`  order_discounts             ${discounts.rowCount}`);
      console.log(`  discount_code_redemptions   ${codes.rowCount}`);
      console.log(`  display_state               ${display.rowCount}`);
      console.log(`  inventory_ledger detached   ${detached.rowCount}`);
      console.log('\nDone. audit_logs and inventory_ledger history are still there.\n');
    } catch (error) {
      await client.query('rollback');
      console.error(`\n[failed] rolled back, nothing was deleted: ${error.message}\n`);
      process.exitCode = 1;
    }
  }
} finally {
  await client.end();
}
