const BASE = 'http://localhost:3000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'CafeDemo12345';
const BRANCH = '00000000-0000-4000-8000-000000000010';

async function session(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0]).filter(Boolean).join('; ');
  return { cookie, status: res.status };
}
async function call(cookie, path, init = {}) {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) } });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
  return { status: res.status, body };
}

const cashier = await session('cashier.maadi@demo.local');
const manager = await session('manager.maadi@demo.local');

let shift = (await call(cashier.cookie, `/api/shifts?branchId=${BRANCH}`)).body?.data?.shift;
if (!shift) {
  const opened = await call(cashier.cookie, '/api/shifts', { method: 'POST', body: JSON.stringify({ branchId: BRANCH, openingFloatMinor: 10000 }) });
  console.log('shift opened:', opened.status);
  shift = (await call(cashier.cookie, `/api/shifts?branchId=${BRANCH}`)).body?.data?.shift;
}
console.log('shift id:', shift?.id, 'opening float:', shift?.openingFloatMinor);

// A cash sale in this shift.
const phone = `0109977${String(Date.now()).slice(-4)}`;
const customer = await call(cashier.cookie, '/api/customers', { method: 'POST', body: JSON.stringify({ name: 'QA Shift', phone }) });
const customerId = customer.body?.data?.customer?.id;
const menu = await call(cashier.cookie, `/api/menu?branchId=${BRANCH}`);
const espresso = menu.body?.data?.categories?.flatMap((c) => c.products).find((p) => p.name === 'Espresso');
const key = `qa-shift-${Date.now()}`;
const order = await call(cashier.cookie, '/api/orders', {
  method: 'POST', headers: { 'idempotency-key': key },
  body: JSON.stringify({ branchId: BRANCH, source: 'POS', serviceType: 'TAKEAWAY', status: 'SUBMITTED', customerId, items: [{ productId: espresso.id, quantity: 1, modifierIds: [] }] }),
});
const orderId = order.body?.data?.order?.id;
const total = order.body?.data?.order?.totalMinor;
const pay = await call(cashier.cookie, `/api/orders/${orderId}/payments`, {
  method: 'POST', headers: { 'idempotency-key': `${key}-pay` },
  body: JSON.stringify({ amountMinor: total, method: 'CASH' }),
});
console.log('sale:', order.status, 'pay:', pay.status, 'total:', total);

// Close the drawer with exactly what should be in it.
const counted = (shift?.openingFloatMinor ?? 0) + total;
const closed = await call(cashier.cookie, `/api/shifts/${shift.id}/close`, { method: 'POST', body: JSON.stringify({ countedCashMinor: counted }) });
console.log('close:', closed.status, closed.status >= 400 ? JSON.stringify(closed.body).slice(0, 160) : '');
const z = closed.body?.data?.zReport;
if (z) {
  console.log('Z:', JSON.stringify({
    orders: z.orderCount ?? z.orders ?? null,
    gross: z.grossMinor ?? z.salesMinor ?? null,
    cash: z.cashMinor ?? z.byMethod?.CASH ?? null,
    expected: z.expectedCashMinor ?? null,
    counted: z.countedCashMinor ?? null,
    variance: z.varianceMinor ?? null,
  }));
  console.log('Z keys:', Object.keys(z).join(','));
}

// A second shift closed with the wrong amount must demand a reason.
const again = await call(cashier.cookie, '/api/shifts', { method: 'POST', body: JSON.stringify({ branchId: BRANCH, openingFloatMinor: 0 }) });
const second = (await call(cashier.cookie, `/api/shifts?branchId=${BRANCH}`)).body?.data?.shift;
if (second) {
  const wrong = await call(cashier.cookie, `/api/shifts/${second.id}/close`, { method: 'POST', body: JSON.stringify({ countedCashMinor: 5000 }) });
  console.log('close with variance, no reason:', wrong.status, JSON.stringify(wrong.body?.error?.code ?? wrong.body).slice(0, 80));
  const fixed = await call(cashier.cookie, `/api/shifts/${second.id}/close`, { method: 'POST', body: JSON.stringify({ countedCashMinor: 5000, varianceReason: 'QA variance test', managerPin: process.env.SEED_MANAGER_PIN ?? '2055' }) });
  console.log('close with reason:', fixed.status, JSON.stringify(fixed.body?.data?.zReport ? { variance: fixed.body.data.zReport.varianceMinor } : fixed.body?.error?.code).slice(0, 100));
}
