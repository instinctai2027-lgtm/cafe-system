import { readFileSync } from 'node:fs';
const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const login = async (email) => {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'CafeDemo12345' }) });
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
};
const call = async (cookie, path, init = {}) => {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) } });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, body, text };
};
const cashier = await login('cashier.maadi@demo.local');
const manager = await login('manager.maadi@demo.local');

const created = await call(cashier, '/api/orders', {
  method: 'POST',
  headers: { 'Idempotency-Key': `qa-cp2-${Date.now()}` },
  body: JSON.stringify({
    branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
    source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
    items: [{ productId: ids.kitchenProductId, quantity: 1, modifierIds: [] }],
  }),
});
const order = created.body.data.order;
const cancel = await call(cashier, `/api/orders/${order.id}/status`, { method: 'POST', body: JSON.stringify({ to: 'CANCELLED', reason: 'QA cancel check', managerPin: '2055' }) });
const afterCancel = await call(cashier, `/api/orders/${order.id}`);
console.log('cancel with PIN:', cancel.status, cancel.body?.error?.code ?? '', '| status now:', afterCancel.body?.data?.order?.status);
const pay = await call(cashier, `/api/orders/${order.id}/payments`, { method: 'POST', headers: { 'Idempotency-Key': `qa-cpp2-${Date.now()}` }, body: JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor }) });
const afterPay = await call(cashier, `/api/orders/${order.id}`);
console.log('pay a cancelled order:', pay.status, pay.body?.error?.code ?? '', '| status now:', afterPay.body?.data?.order?.status, '| paid:', afterPay.body?.data?.order?.paidMinor);

// The Z report for the manager's own branch.
const z = await call(manager, `/api/reports/export?branch=${ids.branchId}&table=daily&days=1`);
console.log('z report own branch:', z.status, z.body?.error?.code ?? String(z.text ?? '').slice(0, 60));
const zOther = await call(manager, `/api/reports/export?branch=00000000-0000-4000-8000-000000000011&table=daily&days=1`);
console.log('z report other branch:', zOther.status, zOther.body?.error?.code ?? '');
