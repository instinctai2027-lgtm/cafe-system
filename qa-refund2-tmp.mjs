const BASE = 'http://127.0.0.1:3000';
const BRANCH = '00000000-0000-4000-8000-000000000011';
const session = async (email) => { const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo#Pass1' }) }); const c = /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1]; return { 'content-type': 'application/json', cookie: `cms_session=${c}` }; };
const cashier = await session('cashier.zayed@demo.local');
const step = async (label, path, body) => {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}${path}`, { method: 'POST', headers: { ...cashier, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
    const text = (await res.text()).slice(0, 150);
    console.log(`${label}: ${res.status} in ${Date.now() - t0}ms ${text.replace(/\s+/g, ' ')}`);
    try { return JSON.parse(text); } catch { return null; }
  } catch (e) {
    console.log(`${label}: FAILED in ${Date.now() - t0}ms ${String(e).slice(0, 120)}`);
    return null;
  }
};
const menu = await (await fetch(`${BASE}/api/menu?branchId=${BRANCH}`, { headers: cashier })).json();
const espresso = (menu?.data?.categories ?? []).flatMap((c) => c.products ?? []).find((p) => /Espresso/i.test(p.name));
const found = await (await fetch(`${BASE}/api/customers?q=01000000009`, { headers: cashier })).json();
const customerId = found?.data?.customers?.[0]?.id;
console.log('customer', customerId);
const order = await step('create order', '/api/orders', { branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', customerId, items: [{ productId: espresso.id, quantity: 1, modifierIds: [] }] });
const orderId = order?.data?.order?.id;
const pay = await step('pay', `/api/orders/${orderId}/payments`, { method: 'CASH', amountMinor: 4725 });
const paymentId = pay?.data?.payment?.id;
console.log('payment', paymentId);
await step('refund too much', `/api/payments/${paymentId}/refund`, { amountMinor: 50000, managerPin: '2468' });
await step('refund wrong pin', `/api/payments/${paymentId}/refund`, { amountMinor: 4725, managerPin: '1111' });
await step('refund right pin', `/api/payments/${paymentId}/refund`, { amountMinor: 4725, managerPin: '2468' });
await step('refund twice', `/api/payments/${paymentId}/refund`, { amountMinor: 4725, managerPin: '2468' });
