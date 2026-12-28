import puppeteer from 'puppeteer-core';

const BASE = 'http://127.0.0.1:3100';
const BRANCH = '00000000-0000-4000-8000-000000000010';
const DRINKS = [
  ['00000000-0000-4000-8000-000000000200', 2],
  ['00000000-0000-4000-8000-000000000201', 1],
];
const jarOf = (cookie) =>
  cookie.split('; ').map((c) => {
    const i = c.indexOf('=');
    return { name: c.slice(0, i), value: c.slice(i + 1), domain: '127.0.0.1', path: '/' };
  });
const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Demo1234!' }),
  });
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const call = async (cookie, path, init = {}) => {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text.slice(0, 300); }
  return { status: res.status, body };
};

const cashier = await login('cashier.maadi@demo.local');
const barista = await login('barista.maadi@demo.local');
const waiter = await login('waiter.maadi@demo.local');

for (let i = 0; i < (process.env.SKIP_ORDERS ? 0 : 2); i++) {
  const made = await call(cashier, '/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': `shot-${Date.now()}-${i}` },
    body: JSON.stringify({
      branchId: BRANCH,
      serviceType: i === 0 ? 'DINE_IN' : 'TAKEAWAY',
      status: 'SUBMITTED',
      items: DRINKS.map(([productId, quantity]) => ({ productId, quantity })),
    }),
  });
  const order = made.body?.data?.order;
  console.log('order', i, made.status, order?.orderNumber);
  if (!order) continue;
  await call(cashier, `/api/orders/${order.id}/payments`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `shotpay-${Date.now()}-${i}` },
    body: JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor }),
  });
  await call(barista, `/api/orders/${order.id}/station`, {
    method: 'POST',
    body: JSON.stringify({ station: 'BAR', status: 'IN_PREP' }),
  });
  const done = await call(barista, `/api/orders/${order.id}/station`, {
    method: 'POST',
    body: JSON.stringify({ station: 'BAR', status: 'READY' }),
  });
  console.log('  finished', done.status, done.body?.data?.order?.status);
}

const manager = await login('manager.maadi@demo.local');
const report = await call(manager, `/api/reports?branchId=${BRANCH}&days=1`);
const summary = report.body?.data?.report?.summary ?? report.body?.data?.summary ?? report.body?.data;
console.log('report status', report.status, JSON.stringify(report.body).slice(0, 500));

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1366, height: 1000 },
});
const page = await browser.newPage();
await page.setCookie(...jarOf(waiter));
await page.goto(`${BASE}/waiter`, { waitUntil: 'load', timeout: 60000 });
await new Promise((r) => setTimeout(r, 3000));
await page.screenshot({ path: '/downloads/waiter-ready.png' });
await page.setCookie(...jarOf(barista));
await page.goto(`${BASE}/kitchen?station=BAR`, { waitUntil: 'load', timeout: 60000 });
await new Promise((r) => setTimeout(r, 3000));
await page.screenshot({ path: '/downloads/bar-board.png' });
const bar = await page.evaluate(() => document.body.innerText.slice(0, 400));
console.log('--- bar ---\n' + bar);
await browser.close();
