import { Client } from 'pg';
import { readFileSync } from 'node:fs';
const sql = readFileSync('drizzle/0009_discount_codes.sql','utf8');
const stmts = sql.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean);
for (const db of ['cms_dev','cms_test']) {
  const c = new Client({ connectionString: `postgres://postgres@127.0.0.1:55432/${db}` });
  await c.connect();
  for (const s of stmts) await c.query(s);
  await c.query("insert into drizzle.__drizzle_migrations (hash, created_at) values ($1,$2)", ['manual-0009', 1798223564614]);
  const r = await c.query("select table_name from information_schema.tables where table_schema='public' and table_name like 'discount_code%' order by 1");
  console.log(db, r.rows.map(x=>x.table_name).join(','));
  await c.end();
}
