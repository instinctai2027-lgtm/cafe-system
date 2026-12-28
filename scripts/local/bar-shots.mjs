import puppeteer from 'puppeteer-core';

const BASE = 'http://127.0.0.1:3100';
const BRANCH = '00000000-0000-4000-8000-000000000010';
const DRINKS = [
  ['00000000-0000-4000-8000-000000000200', 2], // 2 espresso
  ['00000000-0000-4000-8000-000000000201', 1],
];

async function login(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Demo1234!' }),
  });
  if (res.status !== 200) throw new Error(`login ${email} ${res.status}`);
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]);
}

const jar = (cookie) =>
  cookie.map((c) => {
    const i = c.indexOf('=');
    return { name: c.slice(0, i), value: c.slice(i + 1), domain: '127.0.0.1', path: '/' };
  });

const cashierCookie = await login('cashier.maadi@demo.local');
const baristaCookie = await login('barista.maadi@demo.local');
const stationApi = async (path, init = {}) => {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie: baristaCookie.join('; '), ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
  return { status: res.status, body };
};
const api = async (path, init = {}) => {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie: cashierCookie.join('; '), ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
  return { status: res.status, body };
};

// A shift so cash payments land somewhere.
await api('/api/shifts', { method: 'POST', body: JSON.stringify({ branchId: BRANCH, openingFloatMinor: 50000 }) });

const made = [];
for (let i = 0; i < 2; i++) {
  const res = await api('/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': `bar-${Date.now()}-${i}` },
    body: JSON.stringify({
      branchId: BRANCH,
      serviceType: i === 0 ? 'DINE_IN' : 'TAKEAWAY',
      status: 'SUBMITTED',
      items: DRINKS.map(([productId, quantity]) => ({ productId, quantity })),
    }),
  });
  console.log('order', i, res.status, res.body?.data?.order?.orderNumber ?? JSON.stringify(res.body).slice(0, 120));
  if (res.status === 201) {
    const order = res.body.data.order;
    made.push(order);
    await api(`/api/orders/${order.id}/payments`, {
      method: 'POST',
      headers: { 'Idempotency-Key': `barpay-${Date.now()}-${i}` },
      body: JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor }),
    });
  }
}

// Start the first ticket so the board shows both columns.
if (made[0]) {
  const started = await stationApi(`/api/orders/${made[0].id}/station`, {
    method: 'POST',
    body: JSON.stringify({ station: 'BAR', status: 'IN_PREP' }),
  });
  console.log('start ticket 1:', started.status, started.body?.data?.order?.status ?? '');
}

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1366, height: 1000 },
});
const page = await browser.newPage();
await page.setCookie(...jar(baristaCookie));
await page.goto(`${BASE}/kitchen?station=BAR`, { waitUntil: 'load', timeout: 60000 });
await new Promise((r) => setTimeout(r, 3500));
await page.screenshot({ path: '/downloads/bar-board.png', fullPage: false });

const waiterCookie = await login('waiter.maadi@demo.local');
await page.setCookie(...jar(waiterCookie));
// Finish the started ticket so the waiter has something to hand over.
const finished = await stationApi(`/api/orders/${made[0].id}/station`, {
  method: 'POST',
  body: JSON.stringify({ station: 'BAR', status: 'READY' }),
});
console.log('finish ticket 1:', finished.status, finished.body?.data?.order?.status ?? '');
await page.goto(`${BASE}/waiter`, { waitUntil: 'load', timeout: 60000 });
await new Promise((r) => setTimeout(r, 3500));
await page.screenshot({ path: '/downloads/waiter-ready.png', fullPage: false });

const board = await page.evaluate(() => document.body.innerText.slice(0, 1200));
console.log('--- waiter text ---');
console.log(board);
await browser.close();
