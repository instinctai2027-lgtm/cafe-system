const BASE = 'http://127.0.0.1:3000';
const BRANCH = '00000000-0000-4000-8000-000000000011';
async function session(email) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo#Pass1' }) });
  const c = /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1];
  return { 'content-type': 'application/json', cookie: `cms_session=${c}` };
}
const rows = [];
async function call(label, path, init, H) {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...H, 'idempotency-key': crypto.randomUUID(), ...(init?.headers ?? {}) } });
  const text = await res.text();
  let json = null; try { json = JSON.parse(text); } catch {}
  rows.push(`${res.status}\t${label}\t${text.replace(/\s+/g, ' ').slice(0, 160)}`);
  return { status: res.status, json };
}
const manager = await session('manager.zayed@demo.local');
const cashier = await session('cashier.zayed@demo.local');
const menu = await (await fetch(`${BASE}/api/menu?branchId=${BRANCH}`, { headers: cashier })).json();
const espresso = (menu?.data?.categories ?? []).flatMap((c) => c.products ?? []).find((p) => /Espresso/i.test(p.name));
const cust = await call('customer', '/api/customers', { method: 'POST', body: JSON.stringify({ name: 'عميل اختبار', phone: '01000000009' }) }, cashier);
let customerId = cust.json?.data?.customer?.id ?? null;
if (!customerId) {
  const found = await (await fetch(`${BASE}/api/customers?q=01000000009`, { headers: cashier })).json();
  customerId = found?.data?.customers?.[0]?.id ?? null;
  console.log('customer via search:', customerId);
}
const order = async () => (await call('create order', '/api/orders', { method: 'POST', body: JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', customerId, items: [{ productId: espresso.id, quantity: 1, modifierIds: [] }] }) }, cashier)).json?.data?.order;

await call('code 500 EGP', '/api/discount-codes', { method: 'POST', body: JSON.stringify({ code: 'QA500B', mode: 'ONE_TIME', kind: 'AMOUNT', value: 50000, label: 'QA 500', reason: 'QA edge' }) }, manager);
const o1 = await order();
if (o1) await call('apply 500 EGP to 47.25', `/api/orders/${o1.id}/discount`, { method: 'POST', body: JSON.stringify({ code: 'QA500B' }) }, cashier);
const o2 = await order();
if (o2) await call('pay 10.00 of 47.25', `/api/orders/${o2.id}/payments`, { method: 'POST', body: JSON.stringify({ method: 'CASH', amountMinor: 1000 }) }, cashier);
const o3 = await order();
let paymentId = null;
if (o3) {
  const p = await call('pay exact', `/api/orders/${o3.id}/payments`, { method: 'POST', body: JSON.stringify({ method: 'CASH', amountMinor: 4725 }) }, cashier);
  paymentId = p.json?.data?.payment?.id;
}
if (paymentId) {
  await call('refund 500 with wrong pin', '/api/payments', { method: 'POST', body: JSON.stringify({ paymentId, amountMinor: 50000, managerPin: '1111' }) }, cashier);
  await call('refund 500 with right pin', '/api/payments', { method: 'POST', body: JSON.stringify({ paymentId, amountMinor: 50000, managerPin: '2468' }) }, cashier);
}
for (const r of rows) console.log(r);
