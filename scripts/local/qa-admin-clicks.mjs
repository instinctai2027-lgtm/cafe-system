import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'CafeDemo12345';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1000 } });
const page = await browser.newPage();
page.on('response', (r) => { if (r.status() >= 500) console.log('http', r.status(), r.url().slice(0, 70)); });
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 120)));

await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password }) });
}, PASSWORD);
await page.goto(`${BASE}/admin/menu`, { waitUntil: 'domcontentloaded' });

// 1. Add a section through the screen.
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /قسم جديد|Add a section|إضافة قسم/.test(b.textContent || ''));
  if (btn) btn.click();
});
await new Promise((r) => setTimeout(r, 700));
const name = `QA UI ${String(Date.now()).slice(-4)}`;
const typed = await page.evaluate((value) => {
  const inputs = [...document.querySelectorAll('input')].filter((i) => i.offsetParent !== null);
  const target = inputs[inputs.length - 1];
  if (!target) return false;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(target, value);
  target.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}, name);
const saved = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /^(حفظ|إضافة|Save|Add)$/.test((b.textContent || '').trim()));
  if (!btn) return false;
  btn.click();
  return true;
});
await new Promise((r) => setTimeout(r, 2000));
const text = await page.evaluate(() => document.body.innerText);
console.log('section typed:', typed, '| saved:', saved, '| appears:', text.includes(name));
await page.screenshot({ path: '/tmp/qa-admin-menu.png' });

// 2. Delete it again through the screen.
const deleted = await page.evaluate((value) => {
  const rows = [...document.querySelectorAll('li')].filter((li) => (li.textContent || '').includes(value));
  const row = rows[0];
  if (!row) return 'row not found';
  const btn = [...row.querySelectorAll('button')].find((b) => /حذف|Delete/.test(b.textContent || ''));
  if (!btn) return 'no delete button';
  btn.click();
  return 'clicked';
}, name);
await new Promise((r) => setTimeout(r, 900));
const confirmed = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /^(احذف|حذف|Delete|نعم|تأكيد)/.test((b.textContent || '').trim()));
  if (!btn) return 'no confirm';
  btn.click();
  return 'confirmed';
});
await new Promise((r) => setTimeout(r, 1800));
const after = await page.evaluate(() => document.body.innerText);
console.log('delete:', deleted, confirmed, '| gone:', !after.includes(name));

// 3. A duplicate Arabic name must be refused with a message, not a crash.
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /قسم جديد|Add a section|إضافة قسم/.test(b.textContent || ''));
  if (btn) btn.click();
});
await new Promise((r) => setTimeout(r, 600));
await page.evaluate(() => {
  const inputs = [...document.querySelectorAll('input')].filter((i) => i.offsetParent !== null);
  const target = inputs[inputs.length - 1];
  if (!target) return;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(target, 'مشروبات ساخنة');
  target.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /^(حفظ|إضافة|Save|Add)$/.test((b.textContent || '').trim()));
  if (btn) btn.click();
});
await new Promise((r) => setTimeout(r, 1800));
const dupe = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
console.log('duplicate message:', /موجود|already exists|مكرر/.test(dupe));
await page.screenshot({ path: '/tmp/qa-admin-dupe.png' });
await browser.close();
