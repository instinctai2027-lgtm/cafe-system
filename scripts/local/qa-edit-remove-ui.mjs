import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1000 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 120)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async () => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.maadi@demo.local', password: 'CafeDemo12345' }) });
});

// A paid bill with two lines: a sandwich and a coffee.
const created = await page.evaluate(async (payload) => {
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-del-${Date.now()}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  const order = body?.data?.order;
  if (!order) return { failed: res.status, error: body?.error?.code };
  const pay = await fetch(`/api/orders/${order.id}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-del-pay-${Date.now()}` },
    body: JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor }),
  });
  return { id: order.id, number: order.orderNumber, total: order.totalMinor, pay: pay.status };
}, {
  branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
  source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
  items: [
    { productId: ids.kitchenProductId, quantity: 1, modifierIds: [] },
    { productId: ids.barProductId, quantity: 1, modifierIds: [] },
  ],
});
console.log('paid bill:', JSON.stringify(created));
if (!created.id) { await browser.close(); process.exit(0); }

await page.goto(`${BASE}/cashier?order=${created.id}`, { waitUntil: 'domcontentloaded' });
await wait(3500);
const opened = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /تعديل الأصناف/.test(b.textContent || ''));
  if (!btn) return false;
  btn.click();
  return true;
});
await wait(800);

// Take the first line down to zero: that is how a line is removed.
const removed = await page.evaluate(() => {
  const minus = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === '-');
  if (!minus) return 'no minus';
  minus.click();
  return 'clicked';
});
await wait(500);
const saved = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /حفظ التعديل/.test(b.textContent || ''));
  if (!btn) return false;
  btn.click();
  return true;
});
await wait(4000);
const notice = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const noticePart = notice.match(/تم تحديث الأوردر[^|]{0,80}|Order updated[^|]{0,80}/);
console.log('edit opened:', opened, '| minus:', removed, '| saved:', saved, '| notice:', noticePart?.[0] ?? 'n/a');

const after = await page.evaluate(async (orderId) => {
  const res = await fetch(`/api/orders/${orderId}`);
  const body = await res.json();
  return body?.data?.order;
}, created.id);
console.log('after removal:', JSON.stringify({
  lines: after?.items?.length,
  total: after?.totalMinor,
  paid: after?.paidMinor,
  editCount: after?.editCount,
  status: after?.status,
}));
await browser.close();
