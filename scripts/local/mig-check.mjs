import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { readFileSync, readdirSync } from 'node:fs';
import { loadEnv, requireEnv } from './env.mjs';

loadEnv();
const base = new URL(requireEnv('DATABASE_URL'));
const admin = new URL(base); admin.pathname = '/postgres';
const ac = new pg.Client({ connectionString: admin.toString() });
await ac.connect();
for (const name of ['cafe_mig_old', 'cafe_mig_fresh']) {
  await ac.query(`drop database if exists ${name} with (force)`);
  await ac.query(`create database ${name}`);
}
await ac.end();

const urlFor = (name) => { const u = new URL(base); u.pathname = '/' + name; return u.toString(); };
const applied = async (client) => {
  const { rows } = await client.query('select count(*)::int as n from drizzle.__drizzle_migrations');
  return rows[0].n;
};

// A: a database that already ran 0000..0026 only.
const oldUrl = urlFor('cafe_mig_old');
let c = new pg.Client({ connectionString: oldUrl });
await c.connect();
await migrate(drizzle(c), { migrationsFolder: '/tmp/mig26' });
console.log('A: applied up to 0026 =', await applied(c));
await migrate(drizzle(c), { migrationsFolder: 'drizzle' });
console.log('A: after db:setup =', await applied(c));
const { rows: cols } = await c.query(
  `select table_name, column_name from information_schema.columns
    where (table_name='branches' and column_name='delivery_scan_required')
       or (table_name='orders' and column_name in ('edited_at','edit_count'))
       or (table_name='inventory_ledger' and column_name='waste_kind')`,
);
console.log('A: new columns', JSON.stringify(cols));
const { rows: tables } = await c.query(
  `select table_name from information_schema.tables where table_schema='public' and table_name in ('expenses','stocktakes','stocktake_lines') order by 1`,
);
console.log('A: new tables', JSON.stringify(tables));
// Re-running the whole setup must be a no-op and must not fail.
await migrate(drizzle(c), { migrationsFolder: 'drizzle' });
console.log('A: second db:setup =', await applied(c));
// The same five files applied again by hand: the real idempotency check.
for (const file of readdirSync('drizzle').filter((f) => f.endsWith('.sql') && Number(f.slice(0, 4)) >= 27).sort()) {
  const sql = readFileSync(`drizzle/${file}`, 'utf8');
  for (const statement of sql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) {
    await c.query(statement);
  }
  console.log('A: re-ran', file, 'ok');
}
await c.end();

// B: a brand new database takes everything in order.
c = new pg.Client({ connectionString: urlFor('cafe_mig_fresh') });
await c.connect();
await migrate(drizzle(c), { migrationsFolder: 'drizzle' });
console.log('B: fresh applied =', await applied(c));
await c.end();
