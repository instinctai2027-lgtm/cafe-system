import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 950 } });
const kitchen = await browser.newPage();
await kitchen.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await kitchen.evaluate(async () => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'barista.maadi@demo.local', password: 'CafeDemo12345' }) });
});
await kitchen.goto(`${BASE}/kitchen?branch=${ids.branchId}`, { waitUntil: 'domcontentloaded' });
await kitchen.bringToFront();
const cashier = await browser.newPage();
await cashier.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
const created = await cashier.evaluate(async (payload) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.maadi@demo.local', password: 'CafeDemo12345' }) });
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-orphan-${Date.now()}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  return { status: res.status, number: body?.data?.order?.orderNumber, station: body?.data?.order?.items?.[0]?.station, err: body?.error?.code };
}, {
  branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
  source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
  items: [{ productId: ids.orphanProductId, quantity: 1, modifierIds: [] }],
});
console.log('create', JSON.stringify(created));
await kitchen.bringToFront();
await new Promise((r) => setTimeout(r, 7000));
const text = await kitchen.evaluate(() => document.body.innerText);
console.log('kitchen shows orphan product:', text.includes(ids.orphanProductName));
await browser.close();
