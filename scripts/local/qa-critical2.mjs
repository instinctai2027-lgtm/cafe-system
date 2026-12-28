import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const BASE = 'http://localhost:3100';
const PASSWORD = 'CafeDemo12345';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 950 } });

async function staff(email) {
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  const status = await page.evaluate(async ([e, password]) => {
    const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: e, password }) });
    return res.status;
  }, [email, PASSWORD]);
  if (status !== 200) throw new Error(`login ${email} -> ${status}`);
  return page;
}

const kitchen = await staff('barista.maadi@demo.local');
await kitchen.goto(`${BASE}/kitchen?branch=${ids.branchId}`, { waitUntil: 'domcontentloaded' });
const bar = await staff('barista.maadi@demo.local');
await bar.goto(`${BASE}/kitchen?station=BAR&branch=${ids.branchId}`, { waitUntil: 'domcontentloaded' });
const cashier = await staff('cashier.maadi@demo.local');

// Send the order while both stations are open and visible.
await kitchen.bringToFront();
const created = await cashier.evaluate(async (payload) => {
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-critical2-${Date.now()}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  return { status: res.status, order: body?.data?.order };
}, {
  branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
  source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
  items: [
    { productId: ids.kitchenProductId, quantity: 1, modifierIds: [] },
    { productId: ids.barProductId, quantity: 2, modifierIds: [] },
  ],
});
console.log('create', created.status, 'order', created.order?.orderNumber);
const num = created.order?.orderNumber;

await kitchen.bringToFront();
await new Promise((r) => setTimeout(r, 7000));
const kText = await kitchen.evaluate(() => document.body.innerText.replace(/\n+/g, ' | '));
console.log('KITCHEN has order:', kText.includes(`#${num}`), '| kitchen item:', kText.includes(ids.kitchenProductName), '| leaks bar item:', kText.includes(ids.barProductName));

await bar.bringToFront();
await new Promise((r) => setTimeout(r, 7000));
const bText = await bar.evaluate(() => document.body.innerText.replace(/\n+/g, ' | '));
console.log('BAR has order:', bText.includes(`#${num}`), '| bar item:', bText.includes(ids.barProductName), '| leaks kitchen item:', bText.includes(ids.kitchenProductName));

// The kitchen starts its item; the bar's own item must not move with it.
await kitchen.bringToFront();
const started = await kitchen.evaluate((n) => {
  const cards = [...document.querySelectorAll('li, div')].filter((el) => (el.textContent || '').includes(`#${n}`));
  const card = cards[cards.length - 1];
  const btn = card ? [...card.querySelectorAll('button')].find((b) => /ابدأ|Start/.test(b.textContent || '')) : null;
  if (!btn) return false;
  btn.click();
  return true;
}, num);
await new Promise((r) => setTimeout(r, 2500));
console.log('kitchen pressed start:', started);
await bar.bringToFront();
await new Promise((r) => setTimeout(r, 6000));
const bAfter = await bar.evaluate(() => document.body.innerText.replace(/\n+/g, ' | '));
console.log('BAR still has its item pending:', /قيد الانتظار/.test(bAfter), '| bar text:', bAfter.slice(0, 240));
await kitchen.screenshot({ path: '/downloads/qa-kitchen-e2e.png' });
await bar.screenshot({ path: '/downloads/qa-bar-e2e.png' });
await browser.close();
