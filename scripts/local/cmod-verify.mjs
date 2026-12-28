import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const { rows } = await c.query(
  `select o.order_number, o.status, o.total_minor, o.subtotal_minor, o.customer_name, o.source
     from orders o where o.customer_id = '17e8fb4f-a8d0-4864-8d77-5b55d2475a53'
    order by o.order_number desc limit 2`);
console.log('orders', JSON.stringify(rows, null, 1));
const { rows: items } = await c.query(
  `select i.product_name_snapshot, i.quantity, i.unit_price_minor, i.modifiers_total_minor,
          i.line_total_minor, i.modifiers_snapshot
     from order_items i join orders o on o.id = i.order_id
    where o.order_number = $1`, [rows[0].order_number]);
console.log('items', JSON.stringify(items, null, 1));
const { rows: pay } = await c.query(
  `select p.amount_minor, p.method from payments p join orders o on o.id = p.order_id
    where o.order_number = $1`, [rows[0].order_number]);
console.log('payments', JSON.stringify(pay));
await c.end();
