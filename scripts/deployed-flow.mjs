import puppeteer from 'puppeteer-core';
const BASE = 'https://cafe-system-gold.vercel.app';
const BRANCH = '00000000-0000-4000-8000-000000000010';
async function login(email) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }) });
  const c = /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '');
  return c ? c[1] : null;
}
const waiterS = await login('waiter.maadi@demo.local');
const cashierS = await login('cashier.maadi@demo.local');
const managerS = await login('manager.maadi@demo.local');
console.log('sessions', Boolean(waiterS), Boolean(cashierS), Boolean(managerS));

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox','--disable-dev-shm-usage'] });
async function page(session, lang = 'ar') {
  const p = await browser.newPage();
  await p.setViewport({ width: 1280, height: 1000 });
  await p.setCookie({ name: 'cms_lang', value: lang, domain: 'cafe-system-gold.vercel.app', path: '/' });
  await p.setCookie({ name: 'cms_session', value: session, domain: 'cafe-system-gold.vercel.app', path: '/' });
  return p;
}

// 1. floor grid, pick a free table
const w = await page(waiterS);
await w.goto(`${BASE}/waiter`, { waitUntil: 'networkidle2', timeout: 40000 });
await new Promise(r => setTimeout(r, 1200));
await w.screenshot({ path: '/downloads/screens/dep-1-floor.png' });

const picked = await w.evaluate(() => {
  const cards = [...document.querySelectorAll('a[href*="/waiter/"]')].filter(a => (a.textContent ?? '').includes('فاضية'));
  const card = cards[0];
  if (!card) return null;
  const label = (card.textContent ?? '').match(/T\d+/)?.[0] ?? '';
  card.click();
  return label;
});
console.log('picked table', picked);
await new Promise(r => setTimeout(r, 3000));
await w.screenshot({ path: '/downloads/screens/dep-2-table-menu.png' });

// 2. add a product and send
await w.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes('إسبريسو'));
  btn?.click();
});
await new Promise(r => setTimeout(r, 1500));
await w.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes('أضف'));
  btn?.click();
});
await new Promise(r => setTimeout(r, 1500));
await w.screenshot({ path: '/downloads/screens/dep-3-cart.png' });
const sent = await w.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes('ابعت الأوردر'));
  if (!btn || btn.disabled) return 'disabled';
  btn.click();
  return 'clicked';
});
console.log('send', sent);
await new Promise(r => setTimeout(r, 4000));
await w.goto(`${BASE}/waiter`, { waitUntil: 'networkidle2', timeout: 40000 });
await new Promise(r => setTimeout(r, 1500));
await w.screenshot({ path: '/downloads/screens/dep-4-floor-busy.png' });
const busy = await w.evaluate((label) => {
  const card = [...document.querySelectorAll('a[href*="/waiter/"]')].find(a => (a.textContent ?? '').includes(label));
  return card ? (card.textContent ?? '').includes('مشغولة') : null;
}, picked);
console.log('table busy after send', busy);

// 3. cashier settles the order
const c = await page(cashierS);
await c.goto(`${BASE}/cashier`, { waitUntil: 'networkidle2', timeout: 40000 });
await new Promise(r => setTimeout(r, 1500));
const settled = await c.evaluate(() => {
  const rows = [...document.querySelectorAll('button')];
  const row = rows.find(b => (b.textContent ?? '').includes('غير مدفوع'));
  row?.click();
  return row ? (row.textContent ?? '').slice(0, 50) : 'none';
});
console.log('cashier selected', settled);
await new Promise(r => setTimeout(r, 2000));
await c.screenshot({ path: '/downloads/screens/dep-5-cashier-total.png' });
const paid = await c.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find(b => (b.textContent ?? '').includes('سجل الدفع'));
  if (!btn) return 'missing';
  if (btn.disabled) return 'disabled';
  btn.click();
  return 'clicked';
});
console.log('pay', paid);
await new Promise(r => setTimeout(r, 4000));
await c.screenshot({ path: '/downloads/screens/dep-6-paid.png' });

// 4. floor again: the table should be free
await w.goto(`${BASE}/waiter`, { waitUntil: 'networkidle2', timeout: 40000 });
await new Promise(r => setTimeout(r, 1500));
await w.screenshot({ path: '/downloads/screens/dep-7-floor-freed.png' });
const freed = await w.evaluate((label) => {
  const card = [...document.querySelectorAll('a[href*="/waiter/"]')].find(a => (a.textContent ?? '').includes(label));
  return card ? (card.textContent ?? '').includes('فاضية') : null;
}, picked);
console.log('table free after settle', freed);

// 5. a one-time code, used twice, against the deployed API
const mk = await fetch(`${BASE}/api/discount-codes`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${managerS}` }, body: JSON.stringify({ code: `DEP${Date.now().toString().slice(-6)}`, mode: 'ONE_TIME', kind: 'PERCENT', value: 1000, reason: 'deployed check' }) });
const made = await mk.json();
console.log('code create', mk.status, made?.data?.code?.code ?? '');
const code = made?.data?.code?.code;

async function newOrder() {
  const r = await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), cookie: `cms_session=${waiterS}` }, body: JSON.stringify({ branchId: BRANCH, source: 'WAITER', serviceType: 'TAKEAWAY', status: 'SUBMITTED', items: [{ productId: '00000000-0000-4000-8000-000000000200', quantity: 1, modifierIds: [] }] }) });
  return (await r.json()).data.order;
}
const o1 = await newOrder();
const a1 = await fetch(`${BASE}/api/orders/${o1.id}/discount`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${cashierS}` }, body: JSON.stringify({ code }) });
const first = await a1.json();
console.log('first use', a1.status, 'discount', first?.data?.order?.discountMinor);
const o2 = await newOrder();
const a2 = await fetch(`${BASE}/api/orders/${o2.id}/discount`, { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cms_session=${cashierS}` }, body: JSON.stringify({ code }) });
console.log('second use', a2.status, (await a2.text()).slice(0, 90));

// 6. codes screen on the deployed app
const m = await page(managerS);
await m.goto(`${BASE}/admin/discount-codes`, { waitUntil: 'networkidle2', timeout: 40000 });
await new Promise(r => setTimeout(r, 1200));
await m.screenshot({ path: '/downloads/screens/dep-8-codes.png' });

await browser.close();
