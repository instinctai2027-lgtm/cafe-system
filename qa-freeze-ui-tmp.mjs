import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3000';
const BRANCH = '00000000-0000-4000-8000-000000000011';
const login = async (email) => { const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'Demo#Pass1' }) }); const c = /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1]; return { 'content-type': 'application/json', cookie: `cms_session=${c}` }; };
const cashier = await login('cashier.zayed@demo.local');
const menu = await (await fetch(`${BASE}/api/menu?branchId=${BRANCH}`, { headers: cashier })).json();
const espresso = (menu?.data?.categories ?? []).flatMap((c) => c.products ?? []).find((p) => /Espresso/i.test(p.name));
const found = await (await fetch(`${BASE}/api/customers?q=01000000009`, { headers: cashier })).json();
const customerId = found?.data?.customers?.[0]?.id;
const o = await (await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { ...cashier, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ branchId: BRANCH, source: 'POS', status: 'SUBMITTED', serviceType: 'TAKEAWAY', customerId, items: [{ productId: espresso.id, quantity: 1, modifierIds: [] }] }) })).json();
const orderId = o?.data?.order?.id;
const pay = await (await fetch(`${BASE}/api/orders/${orderId}/payments`, { method: 'POST', headers: { ...cashier, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ method: 'CASH', amountMinor: 4725 }) })).json();
const paymentId = pay?.data?.payment?.id;
console.log('order', orderId, 'payment', paymentId);

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 950 });
const cookie = cashier.cookie.split('=')[1];
await page.setCookie({ name: 'cms_session', value: cookie, domain: '127.0.0.1', path: '/' });
await page.goto(`${BASE}/admin/refunds`, { waitUntil: 'domcontentloaded', timeout: 20000 });
await new Promise((r) => setTimeout(r, 1500));
await page.screenshot({ path: '/downloads/qa-refund-01-screen.png' });
// trigger the refund with a wrong manager PIN from the page, exactly what the form sends
const result = await page.evaluate(async ({ paymentId }) => {
  try {
    const res = await fetch(`/api/payments/${paymentId}/refund`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amountMinor: 4725, managerPin: '1111' }), signal: AbortSignal.timeout(20000) });
    return { status: res.status, body: (await res.text()).slice(0, 160) };
  } catch (e) { return { error: String(e).slice(0, 120) }; }
}, { paymentId });
console.log('refund with wrong pin:', JSON.stringify(result));
await page.screenshot({ path: '/downloads/qa-refund-02-frozen.png' });
// now try to load another screen: it should hang too
const nav = await page.goto(`${BASE}/admin/orders`, { waitUntil: 'domcontentloaded', timeout: 25000 }).then((r) => `status ${r?.status()}`).catch((e) => 'TIMEOUT: ' + String(e).slice(0, 80));
console.log('after refund, /admin/orders:', nav);
await page.screenshot({ path: '/downloads/qa-refund-03-orders-hang.png' });
await browser.close();
