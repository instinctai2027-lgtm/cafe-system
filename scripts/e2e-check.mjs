/**
 * End-to-end check over HTTP against a running server with the DEMO seed.
 * It writes orders and money rows: never point it at the cafe's own database.
 *   BASE=http://127.0.0.1:3000 node scripts/e2e-check.mjs
 */
const BASE = process.env.BASE ?? 'http://127.0.0.1:3000';
const BRANCH = '00000000-0000-4000-8000-000000000010';
const WATER = '00000000-0000-4000-8000-000000000209';
const CROISSANT = '00000000-0000-4000-8000-000000000205';
let failures = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  ${JSON.stringify(detail)}`}`);
};

async function login(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: BASE },
    body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }),
  });
  const token = /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')?.[1];
  check(`login ${email}`, res.status === 200 && Boolean(token), res.status);
  return token;
}

async function call(method, path, token, body, headers = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    redirect: 'manual',
    headers: { 'content-type': 'application/json', origin: BASE, cookie: `cms_session=${token}`, ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* page or bytes */ }
  return { status: res.status, data: json?.data, error: json?.error, text };
}
const key = () => ({ 'idempotency-key': crypto.randomUUID() });

const manager = await login('manager.maadi@demo.local');
const cashier = await login('cashier.maadi@demo.local');
const waiter = await login('waiter.maadi@demo.local');

const opened = await call('POST', '/api/shifts', cashier, { branchId: BRANCH, openingFloatMinor: 20000 });
check('open shift', opened.status === 201, opened);
const shiftId = opened.data?.shift?.id;

const stock = async (sku) =>
  (await call('GET', `/api/inventory?branchId=${BRANCH}`, manager)).data.items.find((i) => i.sku === sku).quantityMilli;
const before = await stock('INV-CROISSANT');

const orderKey = key();
const orderBody = {
  branchId: BRANCH, source: 'WAITER', serviceType: 'TAKEAWAY', status: 'SUBMITTED',
  items: [{ productId: CROISSANT, quantity: 2, modifierIds: [] }, { productId: WATER, quantity: 1, modifierIds: [] }],
};
const made = await call('POST', '/api/orders', waiter, orderBody, orderKey);
check('create order', made.status === 201, made.error);
const order = made.data.order;
const again = await call('POST', '/api/orders', waiter, orderBody, orderKey);
check('retried order is not duplicated', again.data?.order?.id === order.id, again.error);
check('ingredients deducted once', before - (await stock('INV-CROISSANT')) === 2000);

const line = order.items[0];
const disc = await call('POST', `/api/orders/${order.id}/items/${line.id}/discount`, cashier, { kind: 'PERCENT', value: 5, reason: 'e2e check' });
check('edit an order line (discount)', disc.status < 300, disc.error);
const total = (await call('GET', `/api/orders/${order.id}`, cashier)).data.order.totalMinor;

const p1 = await call('POST', `/api/orders/${order.id}/payments`, cashier, { method: 'CASH', amountMinor: 5000 }, key());
const p2 = await call('POST', `/api/orders/${order.id}/payments`, cashier, { method: 'CARD', amountMinor: total - 5000 }, key());
check('split payment cash + card', p1.status === 201 && p2.data?.order?.status === 'PAID', p2.error ?? p1.error);

const refundKey = key();
const refundBody = { amountMinor: 1000, managerPin: (process.env.SEED_MANAGER_PIN ?? ''), reason: 'e2e check' };
const r1 = await call('POST', `/api/payments/${p1.data.payment.id}/refund`, manager, refundBody, refundKey);
const r2 = await call('POST', `/api/payments/${p1.data.payment.id}/refund`, manager, refundBody, refundKey);
check('refund, and a retry does not refund twice', r1.status === 201 && r1.data.payment.id === r2.data?.payment?.id, r1.error ?? r2.error);

const second = await call('POST', '/api/orders', waiter, { ...orderBody, items: [{ productId: CROISSANT, quantity: 1, modifierIds: [] }] }, key());
const held = await stock('INV-CROISSANT');
const cancel = await call('POST', `/api/orders/${second.data.order.id}/status`, manager, { to: 'CANCELLED', managerPin: (process.env.SEED_MANAGER_PIN ?? '') });
check('cancel an unpaid order and return stock', cancel.status === 200 && (await stock('INV-CROISSANT')) - held === 1000, cancel.error);

const items = (await call('GET', `/api/inventory?branchId=${BRANCH}`, manager)).data.items;
const beans = items.find((i) => i.sku === 'INV-BEANS');
const adj = await call('POST', `/api/inventory/${beans.id}/adjust`, manager, { branchId: BRANCH, deltaMilli: 500000, note: 'delivery' });
check('inventory adjustment', adj.status < 300, adj.error);

const move = await call('POST', `/api/shifts/${shiftId}/cash-movements`, cashier, { kind: 'EXPENSE', amountMinor: 700, reason: 'ice from the shop' });
check('drawer expense', move.status < 300, move.error);
const expense = await call('POST', '/api/expenses', manager, { branchId: BRANCH, category: 'OPERATING', description: 'e2e rent', amountMinor: 5000 });
check('record an expense', expense.status === 201, expense.error);

const denied = await call('POST', `/api/payments/${p2.data.payment.id}/refund`, waiter, refundBody, key());
check('a waiter may not refund', denied.status === 403, denied.status);

for (const path of ['/reports', '/admin/dashboard', '/admin/expenses', '/admin/refunds', `/print/receipt/${order.id}`]) {
  const page = await call('GET', path, manager);
  check(`page ${path}`, page.status === 200, page.status);
}
const csv = await call('GET', `/api/reports/export?branch=${BRANCH}&table=daily`, manager);
check('report CSV export', csv.status === 200, csv.status);
const escpos = await call('GET', `/api/orders/${order.id}/receipt/escpos`, cashier);
check('ESC/POS receipt bytes', escpos.status === 200 && escpos.text.length > 100, escpos.status);

// float 200.00 + net cash (50.00 - 10.00) - expense 7.00
const close = await call('POST', `/api/shifts/${shiftId}/close`, cashier, { countedCashMinor: 23300 });
check('close shift, drawer balances', close.status === 200 && close.data.zReport.varianceMinor === 0, close.error ?? close.data?.zReport);

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
