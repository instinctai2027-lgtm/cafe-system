import puppeteer from 'puppeteer-core';

const BASE = 'http://127.0.0.1:3100';

async function login(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }),
  });
  const raw = res.headers.get('set-cookie') ?? '';
  const match = /cms_session=([^;]+)/.exec(raw);
  if (!match) throw new Error('no session cookie for ' + email);
  return match[1];
}

const waiterToken = await login('waiter.maadi@demo.local');

async function createOrder(items, tableId) {
  const res = await fetch(`${BASE}/api/orders`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: `cms_session=${waiterToken}`, 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({
      branchId: '00000000-0000-4000-8000-000000000010',
      tableId,
      source: 'WAITER',
      serviceType: 'DINE_IN',
      status: 'SUBMITTED',
      items,
    }),
  });
  const body = await res.json();
  if (!body.ok) throw new Error(JSON.stringify(body.error));
  return body.data.order;
}

const order1 = await createOrder([
  { productId: '00000000-0000-4000-8000-000000000201', quantity: 2, modifierIds: ['00000000-0000-4000-8000-000000000441', '00000000-0000-4000-8000-000000000422'], notes: 'extra hot' },
], '00000000-0000-4000-8000-000000000600');
const order2 = await createOrder([
  { productId: '00000000-0000-4000-8000-000000000207', quantity: 1, modifierIds: [] },
  { productId: '00000000-0000-4000-8000-000000000205', quantity: 2, modifierIds: [] },
], '00000000-0000-4000-8000-000000000603');

// Move the first order into preparation so the kitchen board has two columns filled.
const baristaToken = await login('barista.maadi@demo.local');
await fetch(`${BASE}/api/orders/${order1.id}/items/${order1.items[0].id}/status`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: `cms_session=${baristaToken}` },
  body: JSON.stringify({ status: 'IN_PREP' }),
});

const managerToken = await login('manager.maadi@demo.local');
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

const errors = [];
const page = await browser.newPage();
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('pageerror', (err) => errors.push(String(err)));
await page.setViewport({ width: 1280, height: 900 });
await page.setCookie({ name: 'cms_session', value: managerToken, domain: '127.0.0.1', path: '/' });

const shots = [
  ['kitchen', '/kitchen?station=KITCHEN'],
  ['bar', '/kitchen?station=BAR'],
  ['cashier', '/cashier'],
  ['admin', '/admin'],
  ['qr', '/order/seed-qr-maadi-table-01-4f8a2c'],
  ['kiosk', '/kiosk/seed-kiosk-maadi-shared-7a3f92c1'],
  ['reports', '/reports'],
  ['people', '/admin/people'],
];

for (const [name, path] of shots) {
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle2', timeout: 20000 });
  await new Promise((resolve) => setTimeout(resolve, 600));
  await page.screenshot({ path: `/downloads/screens/${name}.png`, fullPage: false });
  console.log('shot', name);
}

// Login page without a session.
const anon = await browser.newPage();
await anon.setViewport({ width: 1280, height: 900 });
await anon.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
await anon.screenshot({ path: '/downloads/screens/login.png' });
console.log('shot login');

// Mobile waiter view (tablet portrait).
const tablet = await browser.newPage();
await tablet.setViewport({ width: 834, height: 1112, isMobile: true, hasTouch: true });
await tablet.setCookie({ name: 'cms_session', value: waiterToken, domain: '127.0.0.1', path: '/' });
await tablet.goto(`${BASE}/waiter`, { waitUntil: 'networkidle2' });
await new Promise((resolve) => setTimeout(resolve, 600));
await tablet.screenshot({ path: '/downloads/screens/waiter-tablet.png' });
console.log('shot waiter-tablet');

console.log('console errors:', JSON.stringify(errors.slice(0, 10)));
await browser.close();
