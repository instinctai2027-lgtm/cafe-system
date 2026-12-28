import puppeteer from 'puppeteer-core';
const BASE = 'https://cafe-system-gold.vercel.app';
const BRANCH = '00000000-0000-4000-8000-000000000010';
const TABLE_T3 = '00000000-0000-4000-8000-000000000602';
async function login(email) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }) });
  return /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1];
}
const waiterS = await login('waiter.maadi@demo.local');
const cashierS = await login('cashier.maadi@demo.local');
const managerS = await login('manager.maadi@demo.local');

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox','--disable-dev-shm-usage'] });
const shots = [];
async function snap(session, path, file, clickUnpaid = false) {
  const p = await browser.newPage();
  await p.setViewport({ width: 1280, height: 1000 });
  await p.setCookie({ name: 'cms_lang', value: 'ar', domain: 'cafe-system-gold.vercel.app', path: '/' });
  await p.setCookie({ name: 'cms_session', value: session, domain: 'cafe-system-gold.vercel.app', path: '/' });
  await p.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await new Promise(r => setTimeout(r, 2500));
  if (clickUnpaid) {
    await p.evaluate(() => {
      const row = [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes('غير مدفوع'));
      row?.click();
    });
    await new Promise(r => setTimeout(r, 1500));
  }
  await p.screenshot({ path: `/downloads/screens/${file}` });
  shots.push(file);
  await p.close();
}

async function tableState() {
  return null;
}

// order on T3 through the deployed API
const created = await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), cookie: `cms_session=${waiterS}` }, body: JSON.stringify({ branchId: BRANCH, source: 'WAITER', serviceType: 'DINE_IN', tableId: TABLE_T3, status: 'SUBMITTED', items: [{ productId: '00000000-0000-4000-8000-000000000200', quantity: 1, modifierIds: [] }] }) });
const order = (await created.json()).data.order;
console.log('order', created.status, order.orderNumber, 'table', order.tableId);

await snap(waiterS, '/waiter', 'dep-1-floor-busy.png');

// settle it
const pay = await fetch(`${BASE}/api/orders/${order.id}/payments`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), cookie: `cms_session=${cashierS}` }, body: JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor }) });
console.log('settle', pay.status);
await snap(waiterS, '/waiter', 'dep-2-floor-freed.png');

// cashier screen with an unpaid order selected: read-only total
const open2 = await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), cookie: `cms_session=${waiterS}` }, body: JSON.stringify({ branchId: BRANCH, source: 'WAITER', serviceType: 'TAKEAWAY', status: 'SUBMITTED', items: [{ productId: '00000000-0000-4000-8000-000000000201', quantity: 2, modifierIds: ['00000000-0000-4000-8000-000000000442'] }] }) });
console.log('second order', open2.status);
await snap(cashierS, '/cashier', 'dep-3-cashier-total.png', true);

// code: one-time, used twice
const mk = await fetch(`${BASE}/api/discount-codes`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${managerS}` }, body: JSON.stringify({ code: `DEP${Date.now().toString().slice(-6)}`, mode: 'ONE_TIME', kind: 'PERCENT', value: 1000, reason: 'deployed check' }) });
const made = await mk.json();
const code = made?.data?.code?.code;
console.log('code', mk.status, code);
const o1 = (await (await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), cookie: `cms_session=${waiterS}` }, body: JSON.stringify({ branchId: BRANCH, source: 'WAITER', serviceType: 'TAKEAWAY', status: 'SUBMITTED', items: [{ productId: '00000000-0000-4000-8000-000000000200', quantity: 1, modifierIds: [] }] }) })).json()).data.order;
const a1 = await fetch(`${BASE}/api/orders/${o1.id}/discount`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${cashierS}` }, body: JSON.stringify({ code }) });
console.log('first use', a1.status, 'discount', (await a1.json())?.data?.order?.discountMinor);
const o2 = (await (await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), cookie: `cms_session=${waiterS}` }, body: JSON.stringify({ branchId: BRANCH, source: 'WAITER', serviceType: 'TAKEAWAY', status: 'SUBMITTED', items: [{ productId: '00000000-0000-4000-8000-000000000200', quantity: 1, modifierIds: [] }] }) })).json()).data.order;
const a2 = await fetch(`${BASE}/api/orders/${o2.id}/discount`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${cashierS}` }, body: JSON.stringify({ code }) });
console.log('second use', a2.status, (await a2.text()).slice(0, 80));

await snap(managerS, '/admin/discount-codes', 'dep-4-codes.png');
console.log('shots', shots.join(','));
await browser.close();
