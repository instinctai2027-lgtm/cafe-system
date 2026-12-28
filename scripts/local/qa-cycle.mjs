const BASE = 'http://localhost:3000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'CafeDemo12345';

async function session(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0])
    .filter(Boolean)
    .join('; ');
  return { cookie, status: res.status };
}

async function call(cookie, path, init = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
  return { status: res.status, body };
}

const cashier = await session('cashier.maadi@demo.local');
console.log('cashier login', cashier.status);

const phone = `0109988${String(Date.now()).slice(-4)}`;
const customer = await call(cashier.cookie, '/api/customers', { method: 'POST', body: JSON.stringify({ name: 'QA Cycle', phone }) });
console.log('customer', customer.status, JSON.stringify(customer.body).slice(0, 120));
const customerId = customer.body?.data?.customer?.id ?? customer.body?.data?.id;

const menu = await call(cashier.cookie, '/api/menu?branchId=00000000-0000-4000-8000-000000000010');
const espresso = menu.body?.data?.categories?.flatMap((c) => c.products).find((p) => p.name === 'Espresso');
console.log('espresso found', Boolean(espresso), espresso?.priceMinor);

const key = `qa-cycle-${Date.now()}`;
const payload = {
  branchId: '00000000-0000-4000-8000-000000000010',
  source: 'POS',
  serviceType: 'TAKEAWAY',
  status: 'SUBMITTED',
  customerId,
  items: [{ productId: espresso.id, quantity: 1, modifierIds: [] }],
};
const order = await call(cashier.cookie, '/api/orders', { method: 'POST', headers: { 'idempotency-key': key }, body: JSON.stringify(payload) });
console.log('order', order.status, JSON.stringify(order.body).slice(0, 200));
const orderId = order.body?.data?.order?.id;

// Pressing send twice must not make a second order.
const again = await call(cashier.cookie, '/api/orders', { method: 'POST', headers: { 'idempotency-key': key }, body: JSON.stringify(payload) });
console.log('double submit same order:', again.body?.data?.order?.id === orderId, again.status);

const discount = await call(cashier.cookie, `/api/orders/${orderId}/discount`, { method: 'POST', body: JSON.stringify({ code: 'HA10' }) });
console.log('discount', discount.status, JSON.stringify(discount.body?.data?.order ? { total: discount.body.data.order.totalMinor, discount: discount.body.data.order.discountMinor } : discount.body).slice(0, 140));

const pay = await call(cashier.cookie, `/api/orders/${orderId}/payments`, {
  method: 'POST',
  headers: { 'idempotency-key': `${key}-pay` },
  body: JSON.stringify({ amountMinor: discount.body?.data?.order?.totalMinor ?? espresso.priceMinor, method: 'CASH' }),
});
console.log('payment', pay.status, JSON.stringify(pay.body?.data?.order ? { status: pay.body.data.order.status, paid: pay.body.data.paidMinor ?? pay.body.data.order.paidMinor } : pay.body).slice(0, 160));

const receipt = await fetch(`${BASE}/print/receipt/${orderId}`, { headers: { cookie: cashier.cookie } });
console.log('receipt page', receipt.status);

const barista = await session('barista.maadi@demo.local');
const kitchen = await fetch(`${BASE}/kitchen`, { headers: { cookie: barista.cookie } });
const kitchenHtml = await kitchen.text();
const orderNumber = order.body?.data?.order?.orderNumber;
console.log('kitchen page', kitchen.status, '| shows order', kitchenHtml.includes(`#${orderNumber}`) || kitchenHtml.includes(`>${orderNumber}<`));
