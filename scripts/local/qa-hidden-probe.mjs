import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 950 } });

const kitchen = await browser.newPage();
let polls = 0;
kitchen.on('response', (r) => { if (r.url().includes('/api/orders')) polls += 1; });
await kitchen.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await kitchen.evaluate(async () => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'barista.maadi@demo.local', password: 'CafeDemo12345' }) });
});
await kitchen.goto(`${BASE}/kitchen?branch=${ids.branchId}`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2000));

// A second tab takes the focus, so the board is genuinely hidden.
const other = await browser.newPage();
await other.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await other.bringToFront();
await new Promise((r) => setTimeout(r, 1000));
console.log('board hidden:', await kitchen.evaluate(() => document.hidden));
const pollsBefore = polls;

const cashier = await browser.newPage();
await cashier.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
const created = await cashier.evaluate(async (payload) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.maadi@demo.local', password: 'CafeDemo12345' }) });
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-hidden-${Date.now()}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  return { status: res.status, number: body?.data?.order?.orderNumber, id: body?.data?.order?.id };
}, {
  branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
  source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
  items: [{ productId: ids.kitchenProductId, quantity: 1, modifierIds: [] }],
});
console.log('created while hidden:', JSON.stringify(created));
await cashier.close();
await other.bringToFront();
await new Promise((r) => setTimeout(r, 10000));
const stillHidden = await kitchen.evaluate(() => document.hidden);
const text = await kitchen.evaluate(() => document.body.innerText);
console.log('polls during 10s while hidden:', polls - pollsBefore, '| hidden still:', stillHidden);
console.log('ticket appeared without focus:', text.includes(`#${created.number}`));

// Pay it and check the station drops it (the filter excludes PAID).
const pay = await other.evaluate(async ([orderId, branchId]) => {
  const res = await fetch(`/api/orders/${orderId}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-pay-${Date.now()}` },
    body: JSON.stringify({ branchId, method: 'CASH', amountMinor: 7000, tenderedMinor: 7000 }),
  });
  return { status: res.status, body: (await res.text()).slice(0, 200) };
}, [created.id, ids.branchId]);
console.log('pay:', JSON.stringify(pay));
await new Promise((r) => setTimeout(r, 9000));
const afterPay = await kitchen.evaluate(() => document.body.innerText);
console.log('ticket gone after payment:', !afterPay.includes(`#${created.number}`));
await browser.close();
