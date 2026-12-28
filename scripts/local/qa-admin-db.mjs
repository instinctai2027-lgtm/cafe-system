import pg from 'pg';
import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1100 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 100)));

async function openMenu() {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await page.evaluate(async (password) => {
    await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password }) }).catch(() => {});
  }, process.env.SEED_PASSWORD ?? 'CafeDemo12345').catch(() => {});
  await page.goto(`${BASE}/admin/menu`, { waitUntil: 'domcontentloaded' }).catch(() => {});
  await sleep(2500);
}

const stamp = String(Date.now()).slice(-5);
const productName = `QA UI ${stamp}`;
const sku = `QAUI-${stamp}`;

await openMenu();
const submitted = await page.evaluate((name, skuValue) => {
  const form = [...document.querySelectorAll('form')].find((f) => /إضافة صنف|Add a product/.test(f.textContent || ''));
  if (!form) return 'no form';
  const inputs = [...form.querySelectorAll('input')];
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const fill = (el, value) => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
  fill(inputs[0], name);
  if (inputs[1]) fill(inputs[1], `${name} ع`);
  const price = inputs.find((i) => i.inputMode === 'decimal' || i.inputMode === 'numeric') ?? inputs[2];
  if (price) fill(price, '25');
  const submit = [...form.querySelectorAll('button')].find((b) => b.type === 'submit');
  if (!submit) return 'no submit';
  submit.click();
  return 'submitted';
}, productName, sku).catch((e) => `eval error ${e.message.slice(0, 60)}`);
console.log('1 submit:', submitted);

let row = null;
for (let i = 0; i < 12; i += 1) {
  await sleep(1000);
  const { rows } = await db.query('select id, name, base_price_minor from products where name = $1', [productName]);
  if (rows[0]) { row = rows[0]; break; }
}
console.log('2 in database:', Boolean(row), row ? `${row.name} @ ${row.base_price_minor}` : '');

if (row) {
  await openMenu();
  const clicked = await page.evaluate((name) => {
    const item = [...document.querySelectorAll('li')].find((li) => (li.textContent || '').includes(name) && !li.querySelector('ul'));
    if (!item) return 'row missing';
    const btn = [...item.querySelectorAll('button')].find((b) => /^×$|حذف|Delete/.test((b.textContent || '').trim()));
    if (!btn) return 'no delete button';
    btn.click();
    return 'clicked';
  }, productName).catch((e) => `eval error ${e.message.slice(0, 60)}`);
  console.log('3 delete click:', clicked);
  await sleep(1200);
  const confirmed = await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /^(احذف|حذف|Delete|نعم|تأكيد|موافق)/.test((b.textContent || '').trim()));
    if (!btn) return 'no dialog';
    btn.click();
    return 'confirmed';
  }).catch((e) => `eval error ${e.message.slice(0, 60)}`);
  console.log('4 confirm:', confirmed);

  let gone = false;
  for (let i = 0; i < 12; i += 1) {
    await sleep(1000);
    const { rows } = await db.query('select 1 from products where name = $1', [productName]);
    if (rows.length === 0) { gone = true; break; }
  }
  console.log('5 gone from database:', gone);
}

await browser.close();
await db.end();
