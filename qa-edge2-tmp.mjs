const BASE = 'http://127.0.0.1:3000';
const BRANCH = '00000000-0000-4000-8000-000000000011';
async function session(email) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo#Pass1' }) });
  const c = /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1];
  return { 'content-type': 'application/json', cookie: `cms_session=${c}` };
}
const out = [];
const call = async (label, path, init, H) => {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...H, ...(init?.headers ?? {}) } });
  let body = ''; try { body = (await res.text()).slice(0, 200); } catch {}
  out.push(`${res.status}\t${label}\t${body.replace(/\s+/g, ' ').slice(0, 140)}`);
  return { status: res.status, body };
};
const manager = await session('manager.zayed@demo.local');
const cashier = await session('cashier.zayed@demo.local');
const menu = await (await fetch(`${BASE}/api/menu?branchId=${BRANCH}`, { headers: cashier })).json();
const products = (menu?.data?.categories ?? []).flatMap((c) => c.products ?? []);
const espresso = products.find((p) => /Espresso/i.test(p.name));
const unavailable = products.find((p) => p.isAvailable === false);
let cust = await call('create customer (cashier)', '/api/customers', { method: 'POST', body: JSON.stringify({ name: 'عميل اختبار', phone: '010000000099' }) }, cashier);
let customerId = JSON.parse(cust.body.length >= 200 ? '{}' : cust.body).data?.customer?.id;
if (!customerId) {
  const full = await fetch(`${BASE}/api/customers`, { method: 'POST', headers: manager, body: JSON.stringify({ name: 'عميل اختبار', phone: '010000000098' }) });
  const txt = await full.text();
  console.log('customer retry (manager):', full.status, txt.slice(0, 200));
  customerId = JSON.parse(txt).data?.customer?.id;
}
console.log('customerId', customerId, 'unavailable', unavailable?.name);

const order = (items, extra = {}) => call('create order', '/api/orders', { method: 'POST', headers: { 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', customerId, items, ...extra }) }, cashier);

await call('code AMOUNT 500 EGP', '/api/discount-codes', { method: 'POST', body: JSON.stringify({ code: 'QA500', mode: 'ONE_TIME', kind: 'AMOUNT', amountMinor: 50000, label: 'QA 500', reason: 'QA edge test' }) }, manager);
const o1 = await order([{ productId: espresso.id, quantity: 1, modifierIds: [] }]);
const o1id = JSON.parse(o1.body).data?.order?.id;
if (o1id) await call('apply 500 EGP to 47.25 order', `/api/orders/${o1id}/discount`, { method: 'POST', body: JSON.stringify({ code: 'QA500' }) }, cashier);

const o2 = await order([{ productId: espresso.id, quantity: 1, modifierIds: [] }]);
const o2id = JSON.parse(o2.body).data?.order?.id;
if (o2id) {
  await call('pay 10.00 of 47.25', `/api/orders/${o2id}/payments`, { method: 'POST', body: JSON.stringify({ method: 'CASH', amountMinor: 1000 }) }, cashier);
  await call('pay 100.00 of 47.25', `/api/orders/${o2id}/payments`, { method: 'POST', body: JSON.stringify({ method: 'CASH', amountMinor: 10000 }) }, cashier);
}
const o3 = await order([{ productId: espresso.id, quantity: 1, modifierIds: [] }]);
const o3id = JSON.parse(o3.body).data?.order?.id;
if (o3id) {
  await call('pay exact 47.25', `/api/orders/${o3id}/payments`, { method: 'POST', body: JSON.stringify({ method: 'CASH', amountMinor: 4725 }) }, cashier);
  await call('refund 500 on paid order', `/api/orders/${o3id}/status`, { method: 'POST', body: JSON.stringify({ status: 'REFUNDED', reason: 'QA refund' }) }, manager);
}
if (unavailable) await call('order unavailable product', '/api/orders', { method: 'POST', headers: { 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', customerId, items: [{ productId: unavailable.id, quantity: 1, modifierIds: [] }] }) }, cashier);
const o4 = await order([{ productId: espresso.id, quantity: 1, modifierIds: [] }]);
const o4id = JSON.parse(o4.body).data?.order?.id;
if (o4id) await call('redeem 100000 points', `/api/orders/${o4id}/points`, { method: 'POST', body: JSON.stringify({ points: 100000 }) }, cashier);
const key = crypto.randomUUID();
const body = JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', customerId, items: [{ productId: espresso.id, quantity: 1, modifierIds: [] }] });
const a = await call('idem first', '/api/orders', { method: 'POST', headers: { 'idempotency-key': key }, body }, cashier);
const b = await call('idem replay', '/api/orders', { method: 'POST', headers: { 'idempotency-key': key }, body }, cashier);
out.push(`\tidempotency same id?\t${JSON.parse(a.body).data?.order?.id === JSON.parse(b.body).data?.order?.id}`);
for (const line of out) console.log(line);
