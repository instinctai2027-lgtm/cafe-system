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

const cashier = await browser.newPage();
await cashier.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
const result = await cashier.evaluate(async (payload) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.maadi@demo.local', password: 'CafeDemo12345' }) });
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-paid-${Date.now()}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  const order = body?.data?.order;
  const pay = await fetch(`/api/orders/${order.id}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-paid-pay-${Date.now()}` },
    body: JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor }),
  });
  return { order: order.orderNumber, total: order.totalMinor, pay: pay.status, payBody: (await pay.text()).slice(0, 160) };
}, {
  branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
  source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
  items: [{ productId: ids.kitchenProductId, quantity: 1, modifierIds: [] }],
});
console.log('order/pay', JSON.stringify(result));
await cashier.close();
await new Promise((r) => setTimeout(r, 9000));
const text = await kitchen.evaluate(() => document.body.innerText);
console.log('ticket still on the station after payment:', text.includes(`#${result.order}`));
await browser.close();
