import pg from 'pg';
import { orderStatusToken } from '../../src/lib/order-token.ts';

const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const { rows } = await c.query(`select id, order_number from orders where order_number = 13 limit 1`);
const { rows: branch } = await c.query(`select code, name from branches where id = '00000000-0000-4000-8000-000000000010'`);
await c.end();
const token = orderStatusToken(rows[0].id);
const tableSlug = `/t/${(branch[0].code || branch[0].name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-1`;
const targets = [
  ['customer', 3001, `/o/${token}`],
  ['customer', 3001, tableSlug],
  ['customer', 3001, '/shop'],
  ['customer', 3001, '/admin/menu'],
  ['customer', 3001, '/cashier'],
  ['staff', 3000, `/o/${token}`],
];
for (const [name, port, path] of targets) {
  const res = await fetch(`http://127.0.0.1:${port}${path}`, { redirect: 'manual' });
  console.log(name, port, path.slice(0, 40), '->', res.status, res.headers.get('location') ?? '');
}
