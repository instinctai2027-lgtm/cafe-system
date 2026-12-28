import { Client } from 'pg';
const c = new Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const r = await c.query(`select oi.station, oi.status, p.name_ar from order_items oi join products p on p.id = oi.product_id join orders o on o.id = oi.order_id where o.order_number = 7`);
for (const row of r.rows) console.log('item', JSON.stringify(row));
const o = await c.query(`select id, branch_id, status, total_minor from orders where order_number = 7`);
console.log('order', JSON.stringify(o.rows[0]));
await c.end();
