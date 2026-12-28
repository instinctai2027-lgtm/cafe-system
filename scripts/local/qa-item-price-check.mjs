import { Client } from 'pg';
import { readFileSync } from 'node:fs';

const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const c = new Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const overrides = await c.query('select product_id, modifier_id, price_delta_minor from product_modifier_prices limit 5');
console.log('overrides in the database:', JSON.stringify(overrides.rows));
const option = overrides.rows[0];
if (!option) { await c.end(); process.exit(0); }
const opt = await c.query('select id, name_ar, price_delta_minor from modifiers where id = $1', [option.modifier_id]);
console.log('the option itself still carries:', JSON.stringify(opt.rows[0]));

const login = async (email) => {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'CafeDemo12345' }) });
  return res.headers.getSetCookie().map((x) => x.split(';')[0]).join('; ');
};
const cookie = await login('cashier.maadi@demo.local');
const res = await fetch(`${BASE}/api/orders`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie, 'Idempotency-Key': `qa-itemprice-${Date.now()}` },
  body: JSON.stringify({
    branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
    source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
    items: [{ productId: option.product_id, quantity: 1, modifierIds: [option.modifier_id] }],
  }),
});
const body = await res.json();
const line = body?.data?.order?.items?.[0];
console.log('order status:', res.status, '| line total:', line?.lineTotalMinor, '| modifier price on the line:', line?.modifiers?.[0]?.priceDeltaMinor, '| unit:', line?.unitPriceMinor);

const persisted = await c.query('select modifiers_snapshot, line_total_minor from order_items where order_id = $1', [body?.data?.order?.id]);
console.log('snapshot in the database:', JSON.stringify(persisted.rows[0]));
await c.end();
