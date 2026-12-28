import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 950 } });

// The station screen, hidden behind another tab, loses the network for a while.
const kitchen = await browser.newPage();
let failures = 0;
kitchen.on('requestfailed', (r) => { if (r.url().includes('/api/orders')) failures += 1; });
await kitchen.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await kitchen.evaluate(async () => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'barista.maadi@demo.local', password: 'CafeDemo12345' }) });
});
await kitchen.goto(`${BASE}/kitchen?branch=${ids.branchId}`, { waitUntil: 'domcontentloaded' });
const other = await browser.newPage();
await other.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await other.bringToFront();
await new Promise((r) => setTimeout(r, 2000));

// Cut the board's network, then raise a ticket while it is offline.
await kitchen.setOfflineMode(true);
await new Promise((r) => setTimeout(r, 6000));
const cashier = await other;
await cashier.evaluate(async () => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.maadi@demo.local', password: 'CafeDemo12345' }) });
});
const created = await cashier.evaluate(async (payload) => {
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-net-${Date.now()}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  return { status: res.status, number: body?.data?.order?.orderNumber };
}, {
  branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
  source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
  items: [{ productId: ids.kitchenProductId, quantity: 1, modifierIds: [] }],
});
console.log('ticket raised while the board was offline:', JSON.stringify(created));
const duringOutage = await kitchen.evaluate(() => document.body.innerText);
console.log('shown during the outage (expected no):', duringOutage.includes(`#${created.number}`), '| failed polls:', failures);

await kitchen.setOfflineMode(false);
await new Promise((r) => setTimeout(r, 12000));
const afterRecovery = await kitchen.evaluate(() => document.body.innerText);
console.log('shown after the network came back:', afterRecovery.includes(`#${created.number}`));
console.log('live badge after recovery:', /مباشر/.test(afterRecovery));

// The report export with the parameter the route actually reads.
const z = await cashier.evaluate(async (branchId) => {
  const res = await fetch(`/api/reports/export?branch=${branchId}&table=daily&days=1`);
  return { status: res.status, head: (await res.text()).slice(0, 80) };
}, ids.branchId);
console.log('report export for a branch:', JSON.stringify(z));
await browser.close();
