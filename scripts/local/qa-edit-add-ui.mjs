import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1000 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 140)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const login = async (email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async (who) => {
    await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: who, password: 'CafeDemo12345' }) });
  }, email);
};

// An order to edit: one kitchen item, paid, so the edit runs against a paid bill.
await login('cashier.maadi@demo.local');
const created = await page.evaluate(async (payload) => {
  const res = await fetch('/api/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-edit-${Date.now()}` },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  const order = body?.data?.order;
  if (!order) return { failed: res.status, error: body?.error?.code ?? body?.error?.message };
  const pay = await fetch(`/api/orders/${order.id}/payments`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'Idempotency-Key': `qa-edit-pay-${Date.now()}` },
    body: JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor }),
  });
  return { number: order.orderNumber, id: order.id, total: order.totalMinor, paid: pay.status, paidMinor: order.paidMinor };
}, {
  branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
  source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
  items: [{ productId: ids.kitchenProductId, quantity: 1, modifierIds: [] }],
});
console.log('order before the edit:', JSON.stringify(created));
if (!created.id) { await browser.close(); process.exit(0); }

// Open it in the till and edit it there.
await page.goto(`${BASE}/cashier`, { waitUntil: 'domcontentloaded' });
await wait(2500);
await page.evaluate((n) => {
  const buttons = [...document.querySelectorAll('button')];
  const paidTab = buttons.find((b) => /مدفوع|Paid/.test(b.textContent || ''));
  if (paidTab) paidTab.click();
}, created.number);
await wait(1500);
const picked = await page.evaluate((n) => {
  const buttons = [...document.querySelectorAll('button')];
  const row = buttons.find((b) => (b.textContent || '').includes(`#${n}`));
  if (!row) return false;
  row.click();
  return true;
}, created.number);
await wait(1500);
const editOpened = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /تعديل الأصناف|Change the items/.test(b.textContent || ''));
  if (!btn) return false;
  btn.click();
  return true;
});
await wait(800);
console.log('picked order:', picked, '| edit opened:', editOpened);

// Add a bar item and take one of the existing ones down by one.
const added = await page.evaluate(() => {
  const select = [...document.querySelectorAll('select')].find((s) => (s.textContent || '').includes('اختر صنف') || (s.textContent || '').includes('Choose an item'));
  if (!select) return 'no select';
  const option = [...select.querySelectorAll('option')].find((o) => o.value);
  if (!option) return 'no option';
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
  setter.call(select, option.value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
  return option.textContent;
});
await wait(600);
const pushed = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /^(إضافة|Add)$/.test((b.textContent || '').trim()));
  if (!btn) return false;
  btn.click();
  return true;
});
await wait(600);
const saved = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /حفظ التعديل|Save/.test(b.textContent || ''));
  if (!btn) return false;
  btn.click();
  return true;
});
await wait(4000);
const notice = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 400));
console.log('picked product:', added, '| pushed:', pushed, '| saved:', saved);
console.log('screen after save:', notice.slice(0, 260));
await page.screenshot({ path: '/downloads/qa-edit-add.png' });

// What the server stored.
const after = await page.evaluate(async (orderId) => {
  const res = await fetch(`/api/orders/${orderId}`);
  const body = await res.json();
  return body?.data?.order;
}, created.id);
console.log('after the edit:', JSON.stringify({
  status: after?.status,
  total: after?.totalMinor,
  paid: after?.paidMinor,
  editCount: after?.editCount,
  lines: after?.items?.length,
}));
await browser.close();
