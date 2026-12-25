import { Client } from 'pg';
import { readFileSync } from 'node:fs';
const c = new Client({ connectionString: readFileSync('/tmp/neon2','utf8'), ssl: { rejectUnauthorized: false } });
await c.connect();
const o = await c.query('select order_number, status, total_minor, created_at from orders order by created_at desc limit 3');
console.log('orders', o.rowCount, JSON.stringify(o.rows));
const i = await c.query('select count(*)::int n from order_items');
console.log('order_items', i.rows[0].n);
await c.end();
