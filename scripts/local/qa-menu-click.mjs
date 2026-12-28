import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1100 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 100)));
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password }) });
}, process.env.SEED_PASSWORD ?? 'CafeDemo12345');
await page.goto(`${BASE}/admin/menu`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2500));

const buttons = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.textContent || '').trim()).filter(Boolean).slice(0, 25));
console.log('buttons:', JSON.stringify(buttons));
const name = `QA UI ${String(Date.now()).slice(-4)}`;

const opened = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /قسم|section/i.test(b.textContent || '') && /جديد|add|إضافة/i.test(b.textContent || ''));
  if (!btn) return false;
  btn.click();
  return true;
});
await new Promise((r) => setTimeout(r, 800));
console.log('opened add-section:', opened);

const filled = await page.evaluate((value) => {
  const inputs = [...document.querySelectorAll('input')].filter((i) => i.offsetParent !== null && i.type !== 'checkbox');
  if (inputs.length === 0) return 0;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(inputs[0], value);
  inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
  return inputs.length;
}, name);
console.log('visible inputs:', filled);

const dialogButtons = await page.evaluate(() => [...document.querySelectorAll('button')].map((b) => (b.textContent || '').trim()).filter(Boolean).slice(-12));
console.log('dialog buttons:', JSON.stringify(dialogButtons));
const saved = await page.evaluate(() => {
  const labels = [...document.querySelectorAll('button')];
  const btn = labels.reverse().find((b) => /حفظ|أضف|إضافة|Save|Add|تأكيد/.test(b.textContent || ''));
  if (!btn) return false;
  btn.click();
  return btn.textContent.trim();
});
await new Promise((r) => setTimeout(r, 2500));
const text = await page.evaluate(() => document.body.innerText);
console.log('saved:', saved, '| section appears:', text.includes(name));
await page.screenshot({ path: '/tmp/qa-menu-click.png' });
await browser.close();
