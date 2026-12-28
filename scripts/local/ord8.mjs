import { Client } from 'pg';
const c = new Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const o = await c.query(`select id, branch_id, order_number, status, subtotal_minor, discount_minor, service_charge_minor, tax_minor, total_minor, edit_count from orders where order_number = 8`);
console.log('order', JSON.stringify(o.rows[0]));
const items = await c.query(`select p.name_ar, p.name, oi.quantity, oi.unit_price_minor, oi.line_total_minor, oi.modifiers_snapshot from order_items oi join products p on p.id = oi.product_id where oi.order_id = $1 order by oi.created_at`, [o.rows[0].id]);
for (const r of items.rows) console.log('item', JSON.stringify(r));
await c.end();
