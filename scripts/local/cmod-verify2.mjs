import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const { rows } = await c.query(
  `select o.id, o.order_number, o.status, o.total_minor, o.customer_id, o.source, o.created_at
     from orders o order by o.created_at desc limit 4`);
console.log('latest', JSON.stringify(rows, null, 1));
for (const o of rows.slice(0,2)) {
  const { rows: items } = await c.query(
    `select product_name_snapshot, quantity, unit_price_minor, modifiers_total_minor, line_total_minor, modifiers_snapshot
       from order_items where order_id = $1`, [o.id]);
  console.log(o.order_number, JSON.stringify(items));
}
await c.end();
