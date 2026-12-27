const BASE = 'http://127.0.0.1:3000';
const BRANCH = '00000000-0000-4000-8000-000000000011';
async function session(email) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo#Pass1' }) });
  const c = /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1];
  return { 'content-type': 'application/json', cookie: `cms_session=${c}` };
}
const results = [];
const call = async (label, path, init, H) => {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...H, ...(init?.headers ?? {}) } });
  let body = '';
  try { body = (await res.text()).slice(0, 220); } catch {}
  results.push({ label, status: res.status, body });
  return { status: res.status, body };
};
const manager = await session('manager.zayed@demo.local');
const cashier = await session('cashier.zayed@demo.local');

const menu = await (await fetch(`${BASE}/api/menu?branchId=${BRANCH}`, { headers: cashier })).json();
const products = (menu?.data?.categories ?? []).flatMap((c) => c.products ?? []);
const espresso = products.find((p) => /Espresso/i.test(p.name));
const unavailable = products.find((p) => p.isAvailable === false);
console.log('products', products.length, 'espresso', espresso?.id, 'unavailable', unavailable?.id ?? 'none');

const createOrder = (items, extra = {}) => call('create order', '/api/orders', {
  method: 'POST',
  headers: { 'idempotency-key': crypto.randomUUID() },
  body: JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', items, ...extra }),
}, cashier);

// 1) 100% fixed discount code
const code100 = await call('create 500 EGP code', '/api/discount-codes', { method: 'POST', body: JSON.stringify({ code: 'QA500', mode: 'ONE_TIME', kind: 'FIXED', amountMinor: 50000, label: 'QA 500', reason: 'QA edge test' }) }, manager);
const o1 = await createOrder([{ productId: espresso.id, quantity: 1, modifierIds: [] }]);
const o1id = JSON.parse(o1.body).data?.order?.id;
if (o1id) await call('apply 500 EGP code to 47.25 order', `/api/orders/${o1id}/discount`, { method: 'POST', body: JSON.stringify({ code: 'QA500' }) }, cashier);

// 2) partial payment
const o2 = await createOrder([{ productId: espresso.id, quantity: 1, modifierIds: [] }]);
const o2id = JSON.parse(o2.body).data?.order?.id;
if (o2id) await call('pay 10.00 on a 47.25 order', `/api/orders/${o2id}/payments`, { method: 'POST', body: JSON.stringify({ method: 'CASH', amountMinor: 1000 }) }, cashier);
if (o2id) await call('pay 100.00 on a 47.25 order', `/api/orders/${o2id}/payments`, { method: 'POST', body: JSON.stringify({ method: 'CASH', amountMinor: 10000 }) }, cashier);

// 3) refund more than paid
if (o2id) await call('refund 500 on that order', `/api/orders/${o2id}/status`, { method: 'POST', body: JSON.stringify({ status: 'REFUNDED', reason: 'QA refund test', amountMinor: 50000 }) }, manager);

// 4) unavailable product
if (unavailable) await call('order an unavailable product', '/api/orders', { method: 'POST', headers: { 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', items: [{ productId: unavailable.id, quantity: 1, modifierIds: [] }] }) }, cashier);

// 5) zero / negative quantity
await call('quantity 0', '/api/orders', { method: 'POST', headers: { 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', items: [{ productId: espresso.id, quantity: 0, modifierIds: [] }] }) }, cashier);
await call('quantity -3', '/api/orders', { method: 'POST', headers: { 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', items: [{ productId: espresso.id, quantity: -3, modifierIds: [] }] }) }, cashier);

// 6) idempotency replay
const key = crypto.randomUUID();
const body = JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', items: [{ productId: espresso.id, quantity: 1, modifierIds: [] }] });
const first = await call('same key first', '/api/orders', { method: 'POST', headers: { 'idempotency-key': key }, body }, cashier);
const second = await call('same key second', '/api/orders', { method: 'POST', headers: { 'idempotency-key': key }, body }, cashier);
const firstId = JSON.parse(first.body).data?.order?.id;
const secondId = JSON.parse(second.body).data?.order?.id;
results.push({ label: 'idempotency same order?', status: 0, body: String(firstId && firstId === secondId) });

// 7) points beyond balance
const o3 = await createOrder([{ productId: espresso.id, quantity: 1, modifierIds: [] }]);
const o3id = JSON.parse(o3.body).data?.order?.id;
if (o3id) await call('redeem 100000 points', `/api/orders/${o3id}/points`, { method: 'POST', body: JSON.stringify({ points: 100000 }) }, cashier);

// 8) cashier tries to read money reports / give discount without code
await call('cashier dashboard api', '/api/admin/scope', { method: 'GET' }, cashier);
for (const r of results) console.log(`${r.status}\t${r.label}\t${r.body.replace(/\s+/g, ' ').slice(0, 150)}`);
