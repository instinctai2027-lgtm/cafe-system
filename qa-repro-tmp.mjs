const BASE = 'http://127.0.0.1:3000';
const BRANCH = '00000000-0000-4000-8000-000000000011';
const log = (m) => console.log(m);
async function req(label, path, init = {}, H = {}) {
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}${path}`, { ...init, headers: { ...H, ...(init.headers ?? {}) }, signal: AbortSignal.timeout(12000) });
    const full = await res.text();
    log(`${label}: ${res.status} ${Date.now() - t0}ms ${full.replace(/\s+/g, ' ').slice(0, 120)}`);
    try { return JSON.parse(full); } catch { return null; }
  } catch (e) { log(`${label}: TIMEOUT/FAIL ${Date.now() - t0}ms ${String(e).slice(0, 90)}`); return null; }
}
const login = async () => {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.zayed@demo.local', password: 'Demo#Pass1' }), signal: AbortSignal.timeout(12000) }).catch(() => null);
  if (!r) return null;
  const c = /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1];
  return { 'content-type': 'application/json', cookie: `cms_session=${c}` };
};
const H = await login();
log('login ok: ' + Boolean(H));
const menu = await (await fetch(`${BASE}/api/menu?branchId=${BRANCH}`, { headers: H })).json();
const espresso = (menu?.data?.categories ?? []).flatMap((c) => c.products ?? []).find((p) => /Espresso/i.test(p.name));
const found = await (await fetch(`${BASE}/api/customers?q=01000000009`, { headers: H })).json();
const customerId = found?.data?.customers?.[0]?.id;
log('customer: ' + customerId);
const o = await req('create order', '/api/orders', { method: 'POST', headers: { 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', customerId, items: [{ productId: espresso.id, quantity: 1, modifierIds: [] }] }) }, H);
const orderId = o?.data?.order?.id ?? null;
log('order: ' + orderId);
if (orderId) await req('partial pay 10.00', `/api/orders/${orderId}/payments`, { method: 'POST', headers: { 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ method: 'CASH', amountMinor: 1000 }) }, H);
log('--- after partial payment ---');
const H2 = await login();
log('second login ok: ' + Boolean(H2));
await req('read order after partial', `/api/orders/${orderId}`, {}, H2 ?? H);
