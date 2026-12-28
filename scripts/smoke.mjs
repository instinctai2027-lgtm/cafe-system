const BASE = 'http://127.0.0.1:3100';
const log = (label, value) => console.log(label.padEnd(30), JSON.stringify(value));

async function login(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }),
  });
  const raw = res.headers.get('set-cookie') ?? '';
  return /cms_session=([^;]+)/.exec(raw)[1];
}

async function call(method, path, token, body, extra = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { cookie: `cms_session=${token}` } : {}),
      ...extra,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
}

const manager = await login('manager.maadi@demo.local');
const cashier = await login('cashier.maadi@demo.local');
const barista = await login('barista.maadi@demo.local');
const waiter = await login('waiter.maadi@demo.local');

const off = await call('PATCH', '/api/menu/products/00000000-0000-4000-8000-000000000200', manager, { branchId: '00000000-0000-4000-8000-000000000010', is86: true });
log('86 espresso', [off.status, off.body.data?.is86]);
const menuOff = await call('GET', '/api/menu?branchId=00000000-0000-4000-8000-000000000010', manager);
const espresso = menuOff.body.data.categories.flatMap((c) => c.products).find((p) => p.sku === 'ESP-01');
log('menu shows 86', [espresso.is86, espresso.isAvailable]);
const on = await call('PATCH', '/api/menu/products/00000000-0000-4000-8000-000000000200', manager, { branchId: '00000000-0000-4000-8000-000000000010', is86: false });
log('restore espresso', [on.status, on.body.data?.is86]);

const price = await call('PATCH', '/api/menu/products/00000000-0000-4000-8000-000000000202', manager, { branchId: '00000000-0000-4000-8000-000000000010', priceMinor: 5500 });
log('price override', [price.status, price.body.data?.priceMinor]);

const opened = await call('POST', '/api/shifts', cashier, { branchId: '00000000-0000-4000-8000-000000000010', openingFloatMinor: 20000 });
// A shift may already be open from an earlier run; the script uses it instead of failing.
const existing = opened.status === 201 ? null : await call('GET', '/api/shifts?branchId=00000000-0000-4000-8000-000000000010', cashier);
const shift = opened.status === 201 ? opened.body.data.shift : existing?.body.data?.shift;
log('open shift', [opened.status, shift?.openingFloatMinor ?? null]);
const shiftId = shift.id;

// The script creates its own order first, so it works on a freshly seeded
// database with no history rather than depending on someone else's order.
const created = await call(
  'POST',
  '/api/orders',
  waiter,
  {
    branchId: '00000000-0000-4000-8000-000000000010',
    source: 'WAITER',
    serviceType: 'TAKEAWAY',
    status: 'SUBMITTED',
    items: [
      // One bar item and one kitchen item, so the station routing and the
      // item-level status flow both have something to work on.
      { productId: '00000000-0000-4000-8000-000000000201', quantity: 2, modifierIds: ['00000000-0000-4000-8000-000000000440'] },
      { productId: '00000000-0000-4000-8000-000000000207', quantity: 1, modifierIds: [] },
    ],
  },
  { 'idempotency-key': crypto.randomUUID() },
);
log('create order', [created.status, created.body.data?.order?.orderNumber, created.body.error?.message]);

const openOrders = await call('GET', '/api/orders?branchId=00000000-0000-4000-8000-000000000010&status=SUBMITTED,IN_PREP,READY,SERVED', cashier);
const target = openOrders.body.data.orders.find((order) => order.id === created.body.data?.order?.id) ?? openOrders.body.data.orders[0];
log('target order', [target.orderNumber, target.totalMinor, target.paidMinor]);

const pay1 = await call('POST', `/api/orders/${target.id}/payments`, cashier, { method: 'CASH', amountMinor: 5000 }, { 'idempotency-key': crypto.randomUUID() });
log('partial payment', [pay1.status, pay1.body.data?.payment?.amountMinor, pay1.body.data?.fullyPaid]);
const remaining = target.totalMinor - target.paidMinor - 5000;
const pay2 = await call('POST', `/api/orders/${target.id}/payments`, cashier, { method: 'CARD', amountMinor: remaining }, { 'idempotency-key': crypto.randomUUID() });
log('final payment', [pay2.status, pay2.body.data?.order?.status, pay2.body.data?.fullyPaid]);

const closed = await call('POST', `/api/shifts/${shiftId}/close`, cashier, { countedCashMinor: 25000 });
log('close shift', [closed.status, closed.body.data?.zReport?.totalsByMethod, closed.body.data?.zReport?.varianceMinor]);

// A separate open order for the kitchen flow: the one above is paid, and a paid
// order is deliberately no longer on the kitchen board.
const kitchenOrder = await call(
  'POST',
  '/api/orders',
  waiter,
  {
    branchId: '00000000-0000-4000-8000-000000000010',
    source: 'WAITER',
    serviceType: 'TAKEAWAY',
    status: 'SUBMITTED',
    items: [{ productId: '00000000-0000-4000-8000-000000000207', quantity: 1, modifierIds: [] }],
  },
  { 'idempotency-key': crypto.randomUUID() },
);
log('kitchen order', [kitchenOrder.status, kitchenOrder.body.data?.order?.orderNumber]);
const kitchenOrders = await call('GET', '/api/orders?branchId=00000000-0000-4000-8000-000000000010&status=SUBMITTED,IN_PREP&station=KITCHEN', barista);
const ticket = kitchenOrders.body.data.orders.find((order) => order.id === kitchenOrder.body.data?.order?.id) ?? kitchenOrders.body.data.orders[0];
const item = ticket.items.find((i) => i.station === 'KITCHEN');
const start = await call('POST', `/api/orders/${ticket.id}/items/${item.id}/status`, barista, { status: 'IN_PREP' });
log('item start', [start.status, start.body.data?.order?.status]);
const ready = await call('POST', `/api/orders/${ticket.id}/items/${item.id}/status`, barista, { status: 'READY' });
log('item ready', [ready.status, ready.body.data?.order?.status]);

const before = await call('GET', '/api/inventory?branchId=00000000-0000-4000-8000-000000000010', manager);
const beans = before.body.data.items.find((i) => i.sku === 'INV-BEANS');
const adjusted = await call('POST', `/api/inventory/${beans.id}/adjust`, manager, { branchId: '00000000-0000-4000-8000-000000000010', deltaMilli: 500000, note: 'delivery' });
log('restock beans', [adjusted.status, beans.quantityMilli, adjusted.body.data?.quantityMilli]);

const audit = await call('GET', '/api/audit?branchId=00000000-0000-4000-8000-000000000010&limit=5', manager);
log('audit actions', audit.body.data.entries.map((e) => e.action));
const drain = await call('POST', '/api/internal/outbox/drain', null, null, { 'x-internal-secret': 'dev-only-internal-job-secret-0123456789abcdef' });
log('outbox drain', [drain.status, drain.body.data]);
const denied = await call('POST', '/api/internal/outbox/drain', null, null, { 'x-internal-secret': 'wrong' });
log('drain bad secret', denied.status);
