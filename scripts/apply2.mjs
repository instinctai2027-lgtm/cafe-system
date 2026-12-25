import { Client } from 'pg';
import { readFileSync } from 'node:fs';
const sql = readFileSync('drizzle/0009_discount_codes.sql','utf8');
const stmts = sql.split('--> statement-breakpoint').map(s=>s.trim()).filter(Boolean);
const c = new Client({ connectionString: 'postgres://postgres@127.0.0.1:55432/cms_dev' });
await c.connect();
for (const [i,s] of stmts.entries()) {
  try { await c.query(s); } catch(e) { console.log('STMT',i,'FAILED:', e.message, '|', (e.detail||'').slice(0,120)); console.log(s.slice(0,160)); break; }
}
const r = await c.query("select table_name from information_schema.tables where table_schema='public' and table_name like 'discount_code%' order by 1");
console.log('tables', r.rows.map(x=>x.table_name).join(','));
await c.end();
