import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'CafeDemo12345';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1000 } });
const page = await browser.newPage();
await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
await page.evaluate(async (email, password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
}, 'cashier.maadi@demo.local', PASSWORD);
await page.goto(`${BASE}/cashier`, { waitUntil: 'networkidle2' });

// An existing customer from the previous run.
const created = await page.evaluate(async () => {
  const res = await fetch('/api/customers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'QA Picker', phone: `01099${String(Date.now()).slice(-6)}` }),
  });
  const body = await res.json();
  return { status: res.status, customer: body?.data?.customer };
});
console.log('created', created.status, created.customer?.phone);
await page.reload({ waitUntil: 'networkidle2' });

const typed = await page.evaluate((phone) => {
  const input = [...document.querySelectorAll('input')].find((i) => (i.placeholder || '').startsWith('01'));
  if (!input) return 'no input';
  input.focus();
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, phone);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return 'typed';
}, created.customer.phone.replace(/^\+20/, '0'));
console.log('typed:', typed, created.customer.phone.replace(/^\+20/, '0'));
await new Promise((r) => setTimeout(r, 2500));
const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
console.log('result visible:', /QA Picker/.test(text));
await page.screenshot({ path: '/tmp/qa-picker.png' });
const clicked = await page.evaluate(() => {
  const nodes = [...document.querySelectorAll('button, li, div[role="option"], [role="option"]')];
  const hit = nodes.find((el) => /QA Picker/.test(el.textContent || '') && el.offsetParent !== null);
  if (!hit) return false;
  hit.click();
  return true;
});
await new Promise((r) => setTimeout(r, 1500));
const after = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
console.log('clicked:', clicked, '| linked:', /QA Picker/.test(after.slice(0, 400)));
await page.screenshot({ path: '/tmp/qa-picker-after.png' });
await browser.close();
