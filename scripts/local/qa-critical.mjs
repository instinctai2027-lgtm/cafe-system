import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const BASE = 'http://localhost:3100';
const PASSWORD = 'CafeDemo12345';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 950 } });

async function staff(email) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => console.log('pageerror', email, e.message.slice(0, 100)));
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  const status = await page.evaluate(async ([e, password]) => {
    const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: e, password }) });
    return res.status;
  }, [email, PASSWORD]);
  if (status !== 200) throw new Error(`login ${email} -> ${status}`);
  return page;
}

// The kitchen and the bar are open first, watching.
const kitchen = await staff('barista.maadi@demo.local');
await kitchen.goto(`${BASE}/kitchen`, { waitUntil: 'domcontentloaded' });
const bar = await browser.newPage();
await bar.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await bar.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'barista.maadi@demo.local', password }) });
}, PASSWORD);
await bar.goto(`${BASE}/kitchen?station=BAR`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 1500));

// The cashier sends one order with a kitchen item and a bar item.
const cashier = await staff('cashier.maadi@demo.local');
const created = await cashier.evaluate(async (payload) => {
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-critical-${Date.now()}` },
    body: JSON.stringify(payload),
  });
  return { status: res.status, body: (await res.text()).slice(0, 400) };
}, {
  branchId: ids.branchId,
  source: 'POS',
  serviceType: 'DINE_IN',
  status: 'SUBMITTED',
  tableId: ids.tableId,
  customerId: ids.customerId,
  items: [
    { productId: ids.kitchenProductId, quantity: 1, modifierIds: [] },
    { productId: ids.barProductId, quantity: 2, modifierIds: [] },
  ],
});
console.log('create', created.status, created.body.slice(0, 120));
const orderNumber = /"orderNumber":(\d+)/.exec(created.body)?.[1] ?? JSON.parse(created.body).data?.order?.orderNumber;

await new Promise((r) => setTimeout(r, 7000));
const onKitchen = await kitchen.evaluate(() => document.body.innerText);
const onBar = await bar.evaluate(() => document.body.innerText);
console.log('order', orderNumber);
console.log('kitchen sees order:', onKitchen.includes(`#${orderNumber}`), '| bar sees order:', onBar.includes(`#${orderNumber}`));
console.log('kitchen shows kitchen item only:', onKitchen.includes(ids.kitchenProductName), '| kitchen leaks bar item:', onKitchen.includes(ids.barProductName));
console.log('bar shows bar item only:', onBar.includes(ids.barProductName), '| bar leaks kitchen item:', onBar.includes(ids.kitchenProductName));
await browser.close();
