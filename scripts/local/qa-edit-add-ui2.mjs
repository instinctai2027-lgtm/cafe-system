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

// A paid bill with one coffee on it.
const created = await page.evaluate(async (payload) => {
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-edit2-${Date.now()}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  const order = body?.data?.order;
  if (!order) return { failed: res.status, error: body?.error?.code };
  const pay = await fetch(`/api/orders/${order.id}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-edit2-pay-${Date.now()}` },
    body: JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor }),
  });
  return { id: order.id, number: order.orderNumber, total: order.totalMinor, payStatus: pay.status };
}, {
  branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
  source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
  items: [{ productId: ids.kitchenProductId, quantity: 1, modifierIds: [] }],
});
console.log('order:', JSON.stringify(created));
if (!created.id) { await browser.close(); process.exit(0); }

// The register's Edit link lands here with the order selected.
await page.goto(`${BASE}/cashier?order=${created.id}`, { waitUntil: 'domcontentloaded' });
await wait(3500);
const selected = await page.evaluate((n) => document.body.innerText.includes(`#${n}`), created.number);
const editOpened = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /تعديل الأصناف|Change the items/.test(b.textContent || ''));
  if (!btn) return false;
  btn.click();
  return true;
});
await wait(900);
console.log('order preselected from the link:', selected, '| edit opened:', editOpened);

const picked = await page.evaluate(() => {
  const select = [...document.querySelectorAll('select')].find((s) => (s.textContent || '').includes('اختر صنف'));
  if (!select) return 'no select';
  const option = [...select.querySelectorAll('option')].find((o) => o.value);
  if (!option) return 'no option';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  setter.call(select, option.value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
  return option.textContent?.trim().slice(0, 40);
});
await wait(500);
const pushed = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'إضافة');
  if (!btn) return false;
  btn.click();
  return true;
});
await wait(500);
const saved = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /حفظ التعديل/.test(b.textContent || ''));
  if (!btn) return false;
  btn.click();
  return true;
});
await wait(4000);
console.log('picked:', picked, '| added:', pushed, '| saved:', saved);
const notice = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
console.log('notice:', /اتحفظ|updated|تم/.test(notice) ? notice.slice(0, 200) : notice.slice(0, 200));

const after = await page.evaluate(async (orderId) => {
  const res = await fetch(`/api/orders/${orderId}`);
  const body = await res.json();
  return body?.data?.order;
}, created.id);
console.log('after:', JSON.stringify({
  lines: after?.items?.length,
  total: after?.totalMinor,
  paid: after?.paidMinor,
  editCount: after?.editCount,
  status: after?.status,
}));
await page.screenshot({ path: '/downloads/qa-edit-add-verified.png' });
await browser.close();
