import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 950 } });

// The kitchen screen, alone and visible.
const kitchen = await browser.newPage();
kitchen.on('response', (r) => { if (r.url().includes('/api/orders')) console.log('poll', new Date().toISOString().slice(11, 19), r.status()); });
await kitchen.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await kitchen.evaluate(async () => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'barista.maadi@demo.local', password: 'CafeDemo12345' }) });
});
await kitchen.goto(`${BASE}/kitchen?branch=${ids.branchId}`, { waitUntil: 'domcontentloaded' });
await kitchen.bringToFront();
await new Promise((r) => setTimeout(r, 3000));
console.log('hidden before order:', await kitchen.evaluate(() => document.hidden));

// Create the order from a second tab, then come straight back to the board.
const cashier = await browser.newPage();
await cashier.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
const created = await cashier.evaluate(async (payload) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.maadi@demo.local', password: 'CafeDemo12345' }) });
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-live-${Date.now()}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  return { status: res.status, number: body?.data?.order?.orderNumber };
}, {
  branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
  source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
  items: [{ productId: ids.kitchenProductId, quantity: 1, modifierIds: [] }],
});
console.log('created', JSON.stringify(created));
await kitchen.bringToFront();
console.log('hidden after bringToFront:', await kitchen.evaluate(() => document.hidden));
await new Promise((r) => setTimeout(r, 12000));
const text = await kitchen.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
console.log('board shows #' + created.number + ':', text.includes(`#${created.number}`));
console.log('first 200:', text.slice(0, 200));
await browser.close();
