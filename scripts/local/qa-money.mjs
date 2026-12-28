import { readFileSync } from 'node:fs';
const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const results = [];
const log = (name, ok, detail) => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  ${detail}`); };

async function login(email, password = 'CafeDemo12345') {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return { cookie, status: res.status };
}
const call = async (cookie, path, init = {}) => {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) } });
  const text = await res.text();
  let body = null; try { body = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, body, text };
};
const newOrder = (cookie) => call(cookie, '/api/orders', {
  method: 'POST',
  headers: { 'Idempotency-Key': `qa-${Math.random().toString(36).slice(2)}` },
  body: JSON.stringify({
    branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
    source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
    items: [{ productId: ids.kitchenProductId, quantity: 1, modifierIds: [] }],
  }),
});

const cashier = await login('cashier.maadi@demo.local');
const manager = await login('manager.maadi@demo.local');
log('cashier login', cashier.status === 200, `status ${cashier.status}`);
log('manager login', manager.status === 200, `status ${manager.status}`);

const key = `qa-dup-${Date.now()}`;
const payload = { branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId, source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED', items: [{ productId: ids.kitchenProductId, quantity: 1, modifierIds: [] }] };
const first = await call(cashier.cookie, '/api/orders', { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(payload) });
const second = await call(cashier.cookie, '/api/orders', { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify(payload) });
log('duplicate submit is one order', first.status === 201 && second.status < 300 && first.body?.data?.order?.id === second.body?.data?.order?.id, `first ${first.status} #${first.body?.data?.order?.orderNumber}, second ${second.status} #${second.body?.data?.order?.orderNumber}`);
const reused = await call(cashier.cookie, '/api/orders', { method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ ...payload, items: [{ productId: ids.barProductId, quantity: 3, modifierIds: [] }] }) });
log('same key, different payload is refused', reused.status >= 400 && reused.status < 500, `status ${reused.status} code ${reused.body?.error?.code}`);

const order = (await newOrder(cashier.cookie)).body.data.order;
const half = Math.floor(order.totalMinor / 2);
const pay1 = await call(cashier.cookie, `/api/orders/${order.id}/payments`, { method: 'POST', headers: { 'Idempotency-Key': `qa-p1-${Date.now()}` }, body: JSON.stringify({ method: 'CASH', amountMinor: half }) });
const pay2 = await call(cashier.cookie, `/api/orders/${order.id}/payments`, { method: 'POST', headers: { 'Idempotency-Key': `qa-p2-${Date.now()}` }, body: JSON.stringify({ method: 'CARD', amountMinor: order.totalMinor - half }) });
const afterSplit = await call(cashier.cookie, `/api/orders/${order.id}`);
log('split payment settles the order', pay1.status < 300 && pay2.status < 300 && afterSplit.body?.data?.order?.status === 'PAID' && afterSplit.body?.data?.order?.paidMinor === order.totalMinor, `pay1 ${pay1.status}, pay2 ${pay2.status}, status ${afterSplit.body?.data?.order?.status}, paid ${afterSplit.body?.data?.order?.paidMinor}/${order.totalMinor}`);

const over = await call(cashier.cookie, `/api/orders/${order.id}/payments`, { method: 'POST', headers: { 'Idempotency-Key': `qa-over-${Date.now()}` }, body: JSON.stringify({ method: 'CASH', amountMinor: 100 }) });
log('a settled order takes no more money', over.status >= 400, `status ${over.status} code ${over.body?.error?.code}`);

const paymentId = pay1.body?.data?.payment?.id;
const badPin = await call(manager.cookie, `/api/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amountMinor: 500, managerPin: '9999' }) });
log('refund with a wrong PIN is refused', badPin.status >= 400 && badPin.status < 500, `status ${badPin.status} code ${badPin.body?.error?.code}`);
const goodPin = await call(manager.cookie, `/api/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amountMinor: 500, managerPin: '2055', reason: 'QA partial refund' }) });
log('refund with the manager PIN goes through', goodPin.status < 300, `status ${goodPin.status}`);
const tooMuch = await call(manager.cookie, `/api/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amountMinor: 999999, managerPin: '2055', reason: 'QA over-refund' }) });
log('refund larger than the payment is refused', tooMuch.status >= 400, `status ${tooMuch.status} code ${tooMuch.body?.error?.code}`);

const cancelled = (await newOrder(cashier.cookie)).body.data.order;
await call(cashier.cookie, `/api/orders/${cancelled.id}/status`, { method: 'POST', body: JSON.stringify({ to: 'CANCELLED', reason: 'QA cancel', managerPin: '2055' }) });
const payCancelled = await call(cashier.cookie, `/api/orders/${cancelled.id}/payments`, { method: 'POST', headers: { 'Idempotency-Key': `qa-cancelpay-${Date.now()}` }, body: JSON.stringify({ method: 'CASH', amountMinor: cancelled.totalMinor }) });
log('a cancelled order cannot be paid', payCancelled.status >= 400, `status ${payCancelled.status} code ${payCancelled.body?.error?.code}`);
const backToSubmitted = await call(cashier.cookie, `/api/orders/${order.id}/status`, { method: 'POST', body: JSON.stringify({ to: 'SUBMITTED' }) });
log('a paid order cannot go back to submitted', backToSubmitted.status >= 400, `status ${backToSubmitted.status} code ${backToSubmitted.body?.error?.code}`);

const open = await call(cashier.cookie, '/api/shifts', { method: 'POST', body: JSON.stringify({ branchId: ids.branchId, openingFloatMinor: 10000 }) });
const shiftId = open.body?.data?.shift?.id;
log('shift opens', open.status < 300 && Boolean(shiftId), `status ${open.status} code ${open.body?.error?.code ?? ''}`);
if (shiftId) {
  const move = await call(cashier.cookie, `/api/shifts/${shiftId}/cash-movements`, { method: 'POST', body: JSON.stringify({ kind: 'EXPENSE', amountMinor: 1500, reason: 'QA milk run' }) });
  log('cash movement recorded', move.status < 300, `status ${move.status} code ${move.body?.error?.code}`);
  const shortClose = await call(cashier.cookie, `/api/shifts/${shiftId}/close`, { method: 'POST', body: JSON.stringify({ countedCashMinor: 100 }) });
  log('closing short without a reason is refused', shortClose.status >= 400, `status ${shortClose.status} code ${shortClose.body?.error?.code}`);
  const close = await call(cashier.cookie, `/api/shifts/${shiftId}/close`, { method: 'POST', body: JSON.stringify({ countedCashMinor: 100, varianceReason: 'QA test variance', managerPin: '2055' }) });
  log('closing with a reason is accepted', close.status < 300, `status ${close.status}`);
}
console.log(`\nSUMMARY ${results.filter((r) => r.ok).length} passed / ${results.filter((r) => !r.ok).length} failed`);
