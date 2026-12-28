import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const BAKERY = { id: '00000000-0000-4000-8000-000000000205', name: 'كرواسون بالزبدة' };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const login = async (email) => {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'CafeDemo12345' }),
  });
  if (res.status !== 200) throw new Error(`login ${email} ${res.status}`);
  return res.headers.getSetCookie().map((c) => c.split(';')[0]);
};

const toCookies = (pairs) =>
  pairs.map((pair) => {
    const index = pair.indexOf('=');
    return { name: pair.slice(0, index), value: pair.slice(index + 1), domain: 'localhost', path: '/' };
  });

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--hide-scrollbars'],
  defaultViewport: { width: 1280, height: 800 },
});

const stationPage = async (cookies, url) => {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setCookie(...toCookies(cookies));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  return page;
};

const staff = await login('barista.maadi@demo.local');
const kitchen = await stationPage(staff, `${BASE}/kitchen?branch=${ids.branchId}`);
const bakery = await stationPage(staff, `${BASE}/kitchen?branch=${ids.branchId}&station=BAKERY`);
await wait(3000);

const cashier = await login('cashier.maadi@demo.local');
const created = await fetch(`${BASE}/api/orders`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    cookie: cashier.join('; '),
    'Idempotency-Key': `qa-live-${Date.now()}`,
  },
  body: JSON.stringify({
    branchId: ids.branchId,
    serviceType: 'TAKEAWAY',
    status: 'SUBMITTED',
    customerId: ids.customerId,
    items: [
      { productId: BAKERY.id, quantity: 1 },
      { productId: ids.barProductId, quantity: 1 },
    ],
  }),
});
const createdBody = await created.json();
const order = createdBody?.data?.order;
console.log('create', created.status, order?.orderNumber ?? JSON.stringify(createdBody).slice(0, 240));
if (!order) process.exit(1);
const startedAt = Date.now();

const text = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const until = async (page, needle, limitMs) => {
  while (Date.now() - startedAt < limitMs) {
    if ((await text(page)).includes(needle)) return Date.now() - startedAt;
    await wait(200);
  }
  return null;
};

const kitchenMs = await until(kitchen, `#${order.orderNumber}`, 15_000);
const bakeryMs = await until(bakery, `#${order.orderNumber}`, 15_000);
const kitchenText = await text(kitchen);
const bakeryText = await text(bakery);
console.log('kitchen ms:', kitchenMs, '| croissant:', kitchenText.includes(BAKERY.name), '| leaked espresso:', kitchenText.includes(ids.barProductName));
console.log('bakery ms:', bakeryMs, '| croissant:', bakeryText.includes(BAKERY.name), '| leaked espresso:', bakeryText.includes(ids.barProductName));
await browser.close();
