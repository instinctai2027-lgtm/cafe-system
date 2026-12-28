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
  return { status: res.status, body };
};

const cashier = await login('cashier.maadi@demo.local');
const manager = await login('manager.maadi@demo.local');

const created = await call(cashier, '/api/orders', {
  method: 'POST',
  headers: { 'Idempotency-Key': `qa-race-${Date.now()}` },
  body: JSON.stringify({
    branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
    source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
    items: [{ productId: ids.kitchenProductId, quantity: 1, modifierIds: [] }],
  }),
});
const order = created.body.data.order;

// Two tills take the whole bill at the same moment, each with its own key.
const payBody = JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor });
const [p1, p2] = await Promise.all([
  call(cashier, `/api/orders/${order.id}/payments`, { method: 'POST', headers: { 'Idempotency-Key': `qa-race-a-${Date.now()}` }, body: payBody }),
  call(manager, `/api/orders/${order.id}/payments`, { method: 'POST', headers: { 'Idempotency-Key': `qa-race-b-${Date.now()}` }, body: payBody }),
]);
const after = await call(cashier, `/api/orders/${order.id}`);
console.log('double payment:', p1.status, p2.status, '| status:', after.body?.data?.order?.status, '| paid:', after.body?.data?.order?.paidMinor, 'of', order.totalMinor);

// The same payment key sent twice at once: one payment row.
const key = `qa-race-same-${Date.now()}`;
const order2 = (await call(cashier, '/api/orders', {
  method: 'POST',
  headers: { 'Idempotency-Key': `qa-race2-${Date.now()}` },
  body: JSON.stringify({
    branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
    source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
    items: [{ productId: ids.barProductId, quantity: 1, modifierIds: [] }],
  }),
})).body.data.order;
const sameBody = JSON.stringify({ method: 'CASH', amountMinor: order2.totalMinor });
const [s1, s2] = await Promise.all([
  call(cashier, `/api/orders/${order2.id}/payments`, { method: 'POST', headers: { 'Idempotency-Key': key }, body: sameBody }),
  call(cashier, `/api/orders/${order2.id}/payments`, { method: 'POST', headers: { 'Idempotency-Key': key }, body: sameBody }),
]);
const after2 = await call(cashier, `/api/orders/${order2.id}`);
console.log('same payment key twice:', s1.status, s2.status, '| paid:', after2.body?.data?.order?.paidMinor, 'of', order2.totalMinor);

// Two refunds of the full amount at once must not both land.
const paymentId = (p1.status === 201 ? p1 : p2).body?.data?.payment?.id;
if (paymentId) {
  const refundBody = JSON.stringify({ amountMinor: order.totalMinor, managerPin: '2055', reason: 'QA race refund' });
  const [r1, r2] = await Promise.all([
    call(manager, `/api/payments/${paymentId}/refund`, { method: 'POST', body: refundBody }),
    call(manager, `/api/payments/${paymentId}/refund`, { method: 'POST', body: refundBody }),
  ]);
  const view = await call(cashier, `/api/orders/${order.id}`);
  console.log('double refund of the same payment:', r1.status, r2.status, '| refunded:', view.body?.data?.order?.refundedMinor, 'of paid', view.body?.data?.order?.paidMinor);
}
