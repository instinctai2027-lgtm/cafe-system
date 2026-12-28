import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1100 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 100)));
page.on('response', (r) => { if (r.status() >= 500) console.log('http', r.status(), r.url().slice(0, 70)); });

await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password }) });
}, process.env.SEED_PASSWORD ?? 'CafeDemo12345');
await page.goto(`${BASE}/admin/menu`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2500));

const stamp = String(Date.now()).slice(-4);
const productName = `QA UI ${stamp}`;

// 1. Add a product through the screen's own form.
const added = await page.evaluate((name, sku) => {
  const form = [...document.querySelectorAll('form')].find((f) => /إضافة صنف|Add a product/.test(f.textContent || ''));
  if (!form) return 'no product form';
  const inputs = [...form.querySelectorAll('input')];
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const nameInput = inputs[0];
  const skuInput = inputs[1];
  const priceInput = inputs.find((i) => i.inputMode === 'decimal' || i.inputMode === 'numeric') ?? inputs[2];
  setter.call(nameInput, name); nameInput.dispatchEvent(new Event('input', { bubbles: true }));
  if (skuInput) { setter.call(skuInput, sku); skuInput.dispatchEvent(new Event('input', { bubbles: true })); }
  if (priceInput) { setter.call(priceInput, '25'); priceInput.dispatchEvent(new Event('input', { bubbles: true })); }
  const submit = [...form.querySelectorAll('button')].find((b) => b.type === 'submit');
  if (!submit) return 'no submit';
  submit.click();
  return 'submitted';
}, productName, `QAUI-${stamp}`);
await new Promise((r) => setTimeout(r, 2500));
let text = await page.evaluate(() => document.body.innerText);
console.log('1 add product:', added, '| visible:', text.includes(productName));
await page.screenshot({ path: '/tmp/qa-admin-product.png' });

// 2. Delete it again through the row's own button.
const deleted = await page.evaluate((name) => {
  const row = [...document.querySelectorAll('li')].find((li) => (li.textContent || '').includes(name) && !li.querySelector('ul'));
  if (!row) return 'row missing';
  const btn = [...row.querySelectorAll('button')].find((b) => /^×$|حذف|Delete/.test((b.textContent || '').trim()));
  if (!btn) return 'no delete button';
  btn.click();
  return 'clicked';
}, productName);
await new Promise((r) => setTimeout(r, 800));
const confirm = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /^(احذف|حذف|Delete|نعم|تأكيد|موافق)/.test((b.textContent || '').trim()));
  if (!btn) return 'no dialog';
  btn.click();
  return 'confirmed';
});
await new Promise((r) => setTimeout(r, 2000));
text = await page.evaluate(() => document.body.innerText);
console.log('2 delete product:', deleted, confirm, '| gone:', !text.includes(productName));

// 3. The section dialog: find the form that is not the product form and submit it.
const sectionName = `قسم QA ${stamp}`;
const opened = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /إضافة قسم|Add a section/.test(b.textContent || ''));
  if (!btn) return false;
  btn.click();
  return true;
});
await new Promise((r) => setTimeout(r, 900));
const forms = await page.evaluate(() => [...document.querySelectorAll('form')].map((f) => ({
  text: (f.textContent || '').replace(/\s+/g, ' ').slice(0, 60),
  buttons: [...f.querySelectorAll('button')].map((b) => `${b.type}:${(b.textContent || '').trim()}`),
  inputs: f.querySelectorAll('input').length,
})));
console.log('3 forms after opening:', JSON.stringify(forms).slice(0, 600));
await browser.close();
