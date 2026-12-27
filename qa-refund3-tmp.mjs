const BASE = 'http://127.0.0.1:3000';
const BRANCH = '00000000-0000-4000-8000-000000000011';
const log = (m) => console.log(m);
async function req(label, path, init = {}, H = {}) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...H, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(15000) });
    const full = await res.text();
    log(`${label}: ${res.status} ${Date.now() - t0}ms ${full.replace(/\s+/g, ' ').slice(0, 130)}`);
    try { return JSON.parse(full); } catch { return null; }
  } catch (e) { log(`${label}: TIMEOUT ${Date.now() - t0}ms ${String(e).slice(0, 80)}`); return null; }
}
const login = async () => { const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.zayed@demo.local', password: 'Demo#Pass1' }), signal: AbortSignal.timeout(15000) }); const c = /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1]; return { 'content-type': 'application/json', cookie: `cms_session=${c}` }; };
const H = await login();
const menu = await (await fetch(`${BASE}/api/menu?branchId=${BRANCH}`, { headers: H })).json();
const espresso = (menu?.data?.categories ?? []).flatMap((c) => c.products ?? []).find((p) => /Espresso/i.test(p.name));
const found = await (await fetch(`${BASE}/api/customers?q=01000000009`, { headers: H })).json();
const customerId = found?.data?.customers?.[0]?.id;
const o = await req('order', '/api/orders', { method: 'POST', headers: { 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', customerId, items: [{ productId: espresso.id, quantity: 1, modifierIds: [] }] }) }, H);
const orderId = o?.data?.order?.id;
const pay = await req('pay 47.25', `/api/orders/${orderId}/payments`, { method: 'POST', headers: { 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ method: 'CASH', amountMinor: 4725 }) }, H);
const paymentId = pay?.data?.payment?.id;
log('payment ' + paymentId);
await req('refund 500 (too much)', `/api/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amountMinor: 50000, managerPin: '2468' }) }, H);
await req('refund wrong pin', `/api/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amountMinor: 4725, managerPin: '1111' }) }, H);
await req('refund right pin', `/api/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amountMinor: 4725, managerPin: '2468' }) }, H);
await req('refund twice', `/api/payments/${paymentId}/refund`, { method: 'POST', body: JSON.stringify({ amountMinor: 4725, managerPin: '2468' }) }, H);
log('--- responsiveness after refunds ---');
await login().then(() => log('login after refunds: ok')).catch((e) => log('login after refunds: FAILED ' + String(e).slice(0, 60)));
await req('order read', `/api/orders/${orderId}`, {}, H);
