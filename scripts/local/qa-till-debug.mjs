import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1280, height: 800 } });
const page = await browser.newPage();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
page.on('response', async (res) => {
  if (res.url().includes('/api/orders') && res.request().method() === 'POST') {
    console.log('POST /api/orders ->', res.status(), (await res.text()).slice(0, 200));
  }
});
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async () => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.maadi@demo.local', password: 'CafeDemo12345' }) });
});
await page.goto(`${BASE}/cashier`, { waitUntil: 'domcontentloaded' });
await wait(2500);

const clicked = await page.evaluate((name) => {
  const button = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes(name));
  if (!button) return 'no product button';
  button.click();
  return 'clicked';
}, ids.kitchenProductName);
await wait(1200);
const afterProduct = await page.evaluate(() => {
  const sheet = document.querySelector('[data-modifier-sheet]');
  const submit = [...document.querySelectorAll('button')].find((b) => /إرسال الطلب|Send order/.test(b.textContent || ''));
  return { sheet: Boolean(sheet), submitDisabled: submit ? submit.disabled : 'no submit', sheetText: sheet ? sheet.innerText.replace(/\s+/g, ' ').slice(0, 120) : '' };
});
console.log('product click:', clicked, JSON.stringify(afterProduct));
await page.evaluate(() => { const add = document.querySelector('[data-add-line]'); if (add) add.click(); });
await wait(1000);
const cart = await page.evaluate(() => {
  const submit = [...document.querySelectorAll('button')].find((b) => /إرسال الطلب|Send order/.test(b.textContent || ''));
  const text = document.body.innerText.replace(/\s+/g, ' ');
  const idx = text.indexOf('طلب');
  return { submitDisabled: submit ? submit.disabled : 'no submit', around: text.slice(Math.max(0, idx - 40), idx + 200) };
});
console.log('cart:', JSON.stringify(cart));
await page.evaluate(() => {
  const submit = [...document.querySelectorAll('button')].find((b) => /إرسال الطلب|Send order/.test(b.textContent || ''));
  if (submit) submit.click();
});
await wait(3500);
const afterSubmit = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const errorish = afterSubmit.match(/خطأ|تعذر|مش|مطلوب|عميل|طاولة|وردية|اختر/g);
console.log('after submit keywords:', errorish ? [...new Set(errorish)].join(',') : 'none');
console.log('after submit head:', afterSubmit.slice(0, 220));
await browser.close();
