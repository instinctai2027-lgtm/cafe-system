import { readFileSync } from 'node:fs';

const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const RIVAL = { email: 'qa.owner@rival.local', password: '2X4-czd7720bXuTVJFKyg-v2' };

const login = async (email, password) => {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return { status: res.status, cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
};
const call = async (cookie, path, init = {}) => {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) } });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, body, text };
};

const demo = await login('manager.maadi@demo.local', 'CafeDemo12345');
const rival = await login(RIVAL.email, RIVAL.password);
console.log('rival login:', rival.status);

// An order that belongs to the demo tenant.
const demoOrders = await call(demo.cookie, `/api/orders?branchId=${ids.branchId}&status=SUBMITTED,PAID&limit=1`);
const target = demoOrders.body?.data?.orders?.[0];
console.log('demo order picked:', target?.orderNumber);

const checks = [
  ['read the other tenant order by id', `/api/orders/${target.id}`],
  ['read the other tenant order items status', `/api/orders/${target.id}/items/${target.items?.[0]?.id ?? '00000000-0000-4000-8000-000000000000'}/status`],
  ['list the other tenant orders', `/api/orders?branchId=${ids.branchId}&status=PAID`],
  ['read the other tenant kitchen board', `/api/orders?branchId=${ids.branchId}&status=SUBMITTED&station=KITCHEN`],
  ['read the other tenant report', `/api/reports/export?branch=${ids.branchId}&table=daily`],
  ['read the other tenant shifts', `/api/shifts?branch=${ids.branchId}`],
  ['read the other tenant menu', `/api/menu?branch=${ids.branchId}`],
];
for (const [label, path] of checks) {
  const res = await call(rival.cookie, path, { method: 'GET' });
  console.log(`${res.status >= 400 ? 'BLOCKED' : 'LEAK?'}  ${label}  status ${res.status} ${res.body?.error?.code ?? ''}`);
}

// Writing into the other tenant: pay their order, cancel it, discount it.
const writes = [
  ['pay their order', `/api/orders/${target.id}/payments`, { method: 'POST', headers: { 'Idempotency-Key': `qa-iso-${Date.now()}` }, body: JSON.stringify({ method: 'CASH', amountMinor: 100 }) }],
  ['cancel their order', `/api/orders/${target.id}/status`, { method: 'POST', body: JSON.stringify({ to: 'CANCELLED', reason: 'QA isolation' }) }],
  ['discount their order', `/api/orders/${target.id}/discount`, { method: 'POST', body: JSON.stringify({ amountMinor: 100 }) }],
  ['edit their order', `/api/orders/${target.id}`, { method: 'PATCH', body: JSON.stringify({ items: [{ productId: ids.kitchenProductId, quantity: 1, modifierIds: [] }] }) }],
];
for (const [label, path, init] of writes) {
  const res = await call(rival.cookie, path, init);
  console.log(`${res.status >= 400 ? 'BLOCKED' : 'LEAK?'}  ${label}  status ${res.status} ${res.body?.error?.code ?? ''}`);
}

// Their own tenant still works.
const own = await call(rival.cookie, '/api/branches');
console.log('rival sees their own branches:', own.status, JSON.stringify(own.body?.data?.branches?.map((b) => b.name)));
