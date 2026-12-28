import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';
const BRANCH = '00000000-0000-4000-8000-000000000010';
async function login(email) {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }) });
  return /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];
}
const manager = await login('manager.maadi@demo.local');
const cashier = await login('cashier.maadi@demo.local');
const waiter = await login('waiter.maadi@demo.local');

async function makeOrder() {
  const r = await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), cookie: `cms_session=${waiter}` }, body: JSON.stringify({ branchId: BRANCH, source: 'WAITER', serviceType: 'TAKEAWAY', status: 'SUBMITTED', items: [{ productId: '00000000-0000-4000-8000-000000000200', quantity: 2, modifierIds: [] }] }) });
  return (await r.json()).data.order;
}

// create a one-time code and a standing campaign code
for (const body of [
  { code: 'ONCE10', mode: 'ONE_TIME', kind: 'PERCENT', value: 1000, reason: 'manager goodwill' },
  { code: 'BLCKFRIDY10', mode: 'STANDING', kind: 'PERCENT', value: 1000, reason: 'black friday campaign' },
]) {
  const r = await fetch(`${BASE}/api/discount-codes`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${manager}` }, body: JSON.stringify(body) });
  const t = await r.text();
  console.log('create', body.code, r.status, t.slice(0, 90));
}

const order = await makeOrder();
console.log('order', order.orderNumber, 'subtotal', order.subtotalMinor);

// lookup before applying
const look = await fetch(`${BASE}/api/discount-codes/lookup`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${cashier}` }, body: JSON.stringify({ code: 'once10', orderId: order.id }) });
console.log('lookup', look.status, JSON.stringify((await look.json()).data?.preview ?? null).slice(0, 160));

// apply the one-time code
const apply = await fetch(`${BASE}/api/orders/${order.id}/discount`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${cashier}` }, body: JSON.stringify({ code: 'ONCE10' }) });
const applied = await apply.json();
console.log('apply code', apply.status, 'discount', applied?.data?.order?.discountMinor, 'total', applied?.data?.order?.totalMinor);

// second use of the same one-time code must fail
const order2 = await makeOrder();
const reuse = await fetch(`${BASE}/api/orders/${order2.id}/discount`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${cashier}` }, body: JSON.stringify({ code: 'ONCE10' }) });
console.log('reuse one-time', reuse.status, (await reuse.text()).slice(0, 100));

// standing code still works
const standing = await fetch(`${BASE}/api/orders/${order2.id}/discount`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${cashier}` }, body: JSON.stringify({ code: 'BLCKFRIDY10' }) });
const st = await standing.json();
console.log('standing code', standing.status, 'discount', st?.data?.order?.discountMinor);

// a cashier must not be able to create codes
const denied = await fetch(`${BASE}/api/discount-codes`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${cashier}` }, body: JSON.stringify({ code: 'CHEAT50', mode: 'STANDING', kind: 'PERCENT', value: 5000, reason: 'cashier attempt' }) });
console.log('cashier create', denied.status, (await denied.text()).slice(0, 90));

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox','--disable-dev-shm-usage'] });
const tables = await (await fetch(`${BASE}/api/tables?branchId=${BRANCH}`, { headers: { cookie: `cms_session=${waiter}` } })).json().catch(() => null);
console.log('tables api', tables ? 'ok' : 'none');

async function shot(locale, session, path, file, clickTable) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 1000 });
  await page.setCookie({ name: 'cms_lang', value: locale, domain: '127.0.0.1', path: '/' });
  await page.setCookie({ name: 'cms_session', value: session, domain: '127.0.0.1', path: '/' });
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle2', timeout: 25000 });
  await new Promise((r) => setTimeout(r, 900));
  if (clickTable) {
    await page.evaluate((n) => {
      const link = [...document.querySelectorAll('a')].find((a) => (a.textContent ?? '').includes(n));
      link?.click();
    }, clickTable);
    await new Promise((r) => setTimeout(r, 1800));
  }
  await page.screenshot({ path: `/downloads/screens/${file}` });
  console.log('shot', file, page.url());
  await page.close();
}

await shot('ar', waiter, '/waiter', 'ar-waiter-grid.png');
await shot('ar', waiter, '/waiter', 'ar-waiter-table.png', 'T1');
await shot('ar', cashier, '/cashier', 'ar-cashier-total-locked.png');
await shot('ar', manager, '/admin/discount-codes', 'ar-discount-codes.png');
await browser.close();
