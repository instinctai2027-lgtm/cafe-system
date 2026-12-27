const BASE = 'http://127.0.0.1:3000';
const BRANCH = '00000000-0000-4000-8000-000000000011';
const session = async (email) => { const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo#Pass1' }) }); const c = /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1]; return { 'content-type': 'application/json', cookie: `cms_session=${c}` }; };
const cashier = await session('cashier.zayed@demo.local');
const manager = await session('manager.zayed@demo.local');
const rows = [];
const call = async (label, path, init, H) => { const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...H, 'idempotency-key': crypto.randomUUID(), ...(init?.headers ?? {}) } }); const t = await res.text(); rows.push(`${res.status}\t${label}\t${t.replace(/\s+/g, ' ').slice(0, 150)}`); try { return JSON.parse(t); } catch { return null; } };
const menu = await (await fetch(`${BASE}/api/menu?branchId=${BRANCH}`, { headers: cashier })).json();
const espresso = (menu?.data?.categories ?? []).flatMap((c) => c.products ?? []).find((p) => /Espresso/i.test(p.name));
const found = await (await fetch(`${BASE}/api/customers?q=01000000009`, { headers: cashier })).json();
const customerId = found?.data?.customers?.[0]?.id;
const o = await call('order', '/api/orders', { method: 'POST', body: JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', customerId, items: [{ productId: espresso.id, quantity: 1, modifierIds: [] }] }) }, cashier);
const orderId = o?.data?.order?.id;
const pay = await call('pay 47.25', `/api/orders/${orderId}/payments`, { method: 'POST', body: JSON.stringify({ method: 'CASH', amountMinor: 4725 }) }, cashier);
const paymentId = pay?.data?.payment?.id;
if (paymentId) {
  await call('refund 500 on 47.25 payment', `/api/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amountMinor: 50000, managerPin: '2468' }) }, cashier);
  await call('refund 47.25 wrong pin', `/api/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amountMinor: 4725, managerPin: '1111' }) }, cashier);
  await call('refund 47.25 right pin', `/api/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amountMinor: 4725, managerPin: '2468' }) }, cashier);
  await call('refund again 47.25', `/api/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amountMinor: 4725, managerPin: '2468' }) }, cashier);
  const after = await (await fetch(`${BASE}/api/orders/${orderId}`, { headers: cashier })).json();
  rows.push(`\torder after refund\tstatus=${after?.data?.order?.status} paid=${after?.data?.order?.paidMinor} total=${after?.data?.order?.totalMinor}`);
}
for (const r of rows) console.log(r);
