import { Client } from 'pg';
import { readFileSync } from 'node:fs';
const c = new Client({ connectionString: readFileSync('/tmp/neon3','utf8'), ssl: { rejectUnauthorized: false } });
await c.connect();
const r = await c.query("select table_name from information_schema.tables where table_schema='public' and table_name like 'discount_code%' order by 1");
console.log('neon tables', r.rows.map(x=>x.table_name).join(','));
await c.end();
