import puppeteer from 'puppeteer-core';

const BASE = 'http://127.0.0.1:3100';
const BRANCH = '00000000-0000-4000-8000-000000000010';
const ESPRESSO = '00000000-0000-4000-8000-000000000200';
const FLAT_WHITE = '00000000-0000-4000-8000-000000000201';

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

const created = [];
for (let i = 0; i < 3; i++) {
  const res = await call(cashier, '/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': `final-${Date.now()}-${i}` },
    body: JSON.stringify({
      branchId: BRANCH,
      serviceType: i === 2 ? 'TAKEAWAY' : 'DINE_IN',
      status: 'SUBMITTED',
      items: [
        { productId: ESPRESSO, quantity: 2 },
        { productId: FLAT_WHITE, quantity: 1 },
      ],
    }),
  });
  const order = res.body?.data?.order;
  console.log('order', i, res.status, order?.orderNumber);
  if (order) created.push(order);
}

// One ticket started, so the board shows both columns.
if (created[0]) {
  const started = await call(barista, `/api/orders/${created[0].id}/station`, {
    method: 'POST',
    body: JSON.stringify({ station: 'BAR', status: 'IN_PREP' }),
  });
  console.log('start', started.status);
}
// One ticket paid and finished, so the waiter's pass has something on it.
if (created[1]) {
  await call(cashier, `/api/orders/${created[1].id}/payments`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `finalpay-${Date.now()}` },
    body: JSON.stringify({ method: 'CASH', amountMinor: created[1].totalMinor }),
  });
  await call(barista, `/api/orders/${created[1].id}/station`, {
    method: 'POST',
    body: JSON.stringify({ station: 'BAR', status: 'IN_PREP' }),
  });
  const done = await call(barista, `/api/orders/${created[1].id}/station`, {
    method: 'POST',
    body: JSON.stringify({ station: 'BAR', status: 'READY' }),
  });
  console.log('finished for the pass', done.status);
}

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1366, height: 1000 },
});
const page = await browser.newPage();
await page.setCookie(...jarOf(barista));
await page.goto(`${BASE}/kitchen?station=BAR`, { waitUntil: 'load', timeout: 60000 });
await new Promise((r) => setTimeout(r, 3000));
await page.screenshot({ path: '/downloads/bar-board.png' });
await page.setCookie(...jarOf(waiter));
await page.goto(`${BASE}/waiter`, { waitUntil: 'load', timeout: 60000 });
await new Promise((r) => setTimeout(r, 3000));
await page.screenshot({ path: '/downloads/waiter-ready.png' });
await browser.close();
console.log('shots done');
