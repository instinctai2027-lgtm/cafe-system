import puppeteer from 'puppeteer-core';

const BASE = 'http://127.0.0.1:3100';
const BR = '00000000-0000-4000-8000-000000000010';
const ESPRESSO = '00000000-0000-4000-8000-000000000200';
const PIN = '2468';

const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Demo1234!' }),
  });
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const call = async (cookie, path, init = {}) => {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
  const t = await res.text();
  try { return { status: res.status, body: JSON.parse(t) }; } catch { return { status: res.status, body: t.slice(0, 200) }; }
};

const cashier = await login('cashier.maadi@demo.local');
const manager = await login('manager.maadi@demo.local');

// A paid order to refund against.
const made = await call(cashier, '/api/orders', {
  method: 'POST',
  headers: { 'Idempotency-Key': `refund-ui-${Date.now()}` },
  body: JSON.stringify({
    branchId: BR,
    serviceType: 'DINE_IN',
    status: 'SUBMITTED',
    items: [{ productId: ESPRESSO, quantity: 2 }],
  }),
});
const order = made.body?.data?.order;
if (!order) throw new Error('order not created: ' + JSON.stringify(made.body).slice(0, 200));
await call(cashier, `/api/orders/${order.id}/payments`, {
  method: 'POST',
  headers: { 'Idempotency-Key': `refund-ui-pay-${Date.now()}` },
  body: JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor }),
});
console.log('paid order', order.orderNumber, order.totalMinor);

const jar = manager.split('; ').map((c) => {
  const i = c.indexOf('=');
  return { name: c.slice(0, i), value: c.slice(i + 1), domain: '127.0.0.1', path: '/' };
});
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1366, height: 1000 },
});
const page = await browser.newPage();
await page.setCookie(...jar);
const answers = [];
page.on('response', async (res) => {
  if (res.url().includes('/refund')) answers.push(`${res.status()} ${res.request().method()} ${res.url().slice(res.url().indexOf('/api'))}`);
});
await page.goto(`${BASE}/admin/refunds?branch=${BR}`, { waitUntil: 'load', timeout: 60000 });
await new Promise((r) => setTimeout(r, 2500));

const pageText = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 400));
console.log('page:', pageText);
const opened = await page.evaluate(() => {
  const row = [...document.querySelectorAll('li')].find((li) => /طلب\s*\d+/.test(li.textContent ?? ''));
  const button = row ? [...row.querySelectorAll('button')].find((b) => /استرداد/.test(b.textContent ?? '')) : null;
  if (!button) return false;
  button.click();
  return true;
});
await new Promise((r) => setTimeout(r, 800));

const filled = await page.evaluate((pin) => {
  const setValue = (input, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const inputs = [...document.querySelectorAll('li input')];
  if (inputs.length < 3) return false;
  setValue(inputs[0], '5.00');
  setValue(inputs[1], 'QA: تجربة استرداد من الشاشة');
  setValue(inputs[2], pin);
  return true;
}, PIN);
await new Promise((r) => setTimeout(r, 500));

const submitted = await page.evaluate(() => {
  const button = [...document.querySelectorAll('li button')].find((b) => /تسجيل الاسترداد/.test(b.textContent ?? ''));
  if (!button) return false;
  button.click();
  return true;
});
await new Promise((r) => setTimeout(r, 3500));
const notice = await page.evaluate(() => {
  const paragraph = [...document.querySelectorAll('p')].map((p) => p.textContent ?? '').find((text) => /تم|فشل|خطأ/.test(text));
  return paragraph?.slice(0, 120) ?? '(no notice)';
});
console.log('opened form:', opened, '| filled:', filled, '| submitted:', submitted);
console.log('notice:', notice);
console.log('refund calls:', answers.join(' | ') || 'none');
await page.screenshot({ path: '/downloads/refund-screen.png' });
await browser.close();
