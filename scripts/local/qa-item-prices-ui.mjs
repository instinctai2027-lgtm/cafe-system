import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1000 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 140)));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async () => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password: 'CafeDemo12345' }) });
});

// 1. A choice group through the screen.
await page.goto(`${BASE}/admin/menu/modifiers`, { waitUntil: 'domcontentloaded' });
await wait(1500);
const groupName = `QA Size ${String(Date.now()).slice(-5)}`;
await page.evaluate((name) => {
  const set = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const inputs = [...document.querySelectorAll('form input')].filter((i) => i.type === 'text' || !i.type);
  set(inputs[0], name);
  set(inputs[1], 'الحجم');
  const max = inputs[3];
  set(max, '1');
}, groupName);
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('form button')].find((b) => /إضافة مجموعة|Add a group/.test(b.textContent || ''));
  if (btn) btn.click();
});
await wait(2500);
const groupCreated = await page.evaluate((name) => document.body.innerText.includes(name), groupName);
console.log('group created through the screen:', groupCreated);

// 2. An option inside it, priced 10.00 at the group level.
await page.evaluate((name) => {
  const rows = [...document.querySelectorAll('li')].filter((li) => (li.textContent || '').includes(name));
  const row = rows[rows.length - 1];
  const btn = row ? [...row.querySelectorAll('button')].find((b) => /إضافة اختيار|Add an option/.test(b.textContent || '')) : null;
  if (btn) btn.click();
}, groupName);
await wait(1200);
await page.evaluate(() => {
  const set = (el, value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const inputs = [...document.querySelectorAll('input')].filter((i) => i.offsetParent !== null && (i.type === 'text' || !i.type));
  const last = inputs.slice(-3);
  set(last[0], 'Large');
  set(last[1], 'كبير');
  set(last[2], '10');
  const save = [...document.querySelectorAll('button')].find((b) => /^(حفظ|Save)$/.test((b.textContent || '').trim()));
  if (save) save.click();
});
await wait(2500);
console.log('option added:', await page.evaluate(() => document.body.innerText.includes('كبير')));

// 3. The item's own price for that option, from the menu screen.
await page.goto(`${BASE}/admin/menu`, { waitUntil: 'domcontentloaded' });
await wait(1500);
const productName = ids.kitchenProductName;
const opened = await page.evaluate((name) => {
  const rows = [...document.querySelectorAll('li')].filter((li) => (li.textContent || '').includes(name));
  const row = rows[0];
  const btn = row ? [...row.querySelectorAll('button')].find((b) => /الاختيارات|Choices/.test(b.textContent || '')) : null;
  if (btn) { btn.click(); return true; }
  return false;
}, productName);
await wait(1200);
const ticked = await page.evaluate(() => {
  // The modal labels the group in Arabic, the way the till shows it.
  const labels = [...document.querySelectorAll('label')].filter((l) => (l.textContent || '').includes('الحجم'));
  const box = labels[0]?.querySelector('input[type="checkbox"]');
  if (box && !box.checked) { box.click(); return true; }
  return Boolean(box);
}, groupName);
await wait(800);
const typed = await page.evaluate(() => {
  const input = [...document.querySelectorAll('input[inputmode="decimal"]')].find((i) => i.offsetParent !== null);
  if (!input) return null;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, '15');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return input.getAttribute('aria-label');
});
console.log('opened item choices:', opened, '| ticked group:', ticked, '| typed price on:', typed);
await page.evaluate(() => {
  const save = [...document.querySelectorAll('button')].find((b) => /^(حفظ|Save)$/.test((b.textContent || '').trim()));
  if (save) save.click();
});
await wait(3000);
console.log('save message:', await page.evaluate(() => {
  const text = document.body.innerText;
  return /اختيارات الصنف اتحفظت|Choices saved/.test(text) ? 'saved' : text.slice(0, 120);
}));
await page.screenshot({ path: '/downloads/qa-item-prices.png' });
await browser.close();
