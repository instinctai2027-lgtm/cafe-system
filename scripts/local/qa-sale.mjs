import pg from 'pg';
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'CafeDemo12345';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query(
  `insert into discount_codes (tenant_id, code, mode, kind, percent_bp, label, reason)
   values ('00000000-0000-4000-8000-000000000001','HA10','STANDING','PERCENT',1000,'10% off','QA run')
   on conflict do nothing`,
).catch(async () => {
  await db.query(`update discount_codes set percent_bp = 1000 where code = 'HA10'`);
});

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1400, height: 1000 },
});
const page = await browser.newPage();
page.on('response', (r) => { if (r.status() >= 500) console.log('http', r.status(), r.url().slice(0, 80)); });
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 140)));

await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
const login = await page.evaluate(async (email, password) => {
  const res = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  return res.status;
}, 'cashier.maadi@demo.local', PASSWORD);
console.log('login', login);

await page.goto(`${BASE}/cashier`, { waitUntil: 'networkidle2' });
const body = () => page.evaluate(() => document.body.innerText);
const hasShift = /فتح وردية|Open shift/.test(await body());
console.log('shift button present:', hasShift);
if (hasShift) {
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /فتح وردية|Open shift/.test(b.textContent || ''));
    if (btn) btn.click();
  });
  await new Promise((r) => setTimeout(r, 900));
  await page.evaluate(() => {
    const inputs = [...document.querySelectorAll('input[inputmode="numeric"], input[type="number"]')];
    const target = inputs[inputs.length - 1];
    if (target) {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(target, '0');
      target.dispatchEvent(new Event('input', { bubbles: true }));
    }
    const confirm = [...document.querySelectorAll('button')].find((b) => /^(فتح|تأكيد|Open|Confirm)/.test((b.textContent || '').trim()));
    if (confirm) confirm.click();
  });
  await new Promise((r) => setTimeout(r, 1500));
}
// A customer has to be linked before an order can be taken.
const phone = '01099887' + String(Date.now()).slice(-3);
const created = await page.evaluate(async (name, phoneNumber) => {
  const res = await fetch('/api/customers', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name, phone: phoneNumber }),
  });
  return { status: res.status, body: (await res.text()).slice(0, 200) };
}, 'QA Customer', phone);
console.log('customer created:', created.status, created.status >= 400 ? created.body : '');
await page.reload({ waitUntil: 'networkidle2' });
await page.evaluate((phoneNumber) => {
  const input = [...document.querySelectorAll('input')].find((i) => (i.placeholder || '').startsWith('01'));
  if (!input) return;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, phoneNumber);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}, phone);
await new Promise((r) => setTimeout(r, 1800));
const picked = await page.evaluate(() => {
  const hit = [...document.querySelectorAll('button, li')].find((el) => /QA Customer/.test(el.textContent || ''));
  if (!hit) return false;
  hit.click();
  return true;
});
console.log('customer picked:', picked);
await new Promise((r) => setTimeout(r, 900));
await page.screenshot({ path: '/tmp/qa-cashier-1.png' });

await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes('إسبريسو'));
  if (btn) btn.click();
});
await new Promise((r) => setTimeout(r, 800));
await page.evaluate(() => { const add = document.querySelector('[data-add-line]'); if (add) add.click(); });
await new Promise((r) => setTimeout(r, 900));
console.log('line added:', /إسبريسو/.test(await body()));

const filled = await page.evaluate(() => {
  const input = [...document.querySelectorAll('input')].find((i) => (i.className || '').includes('uppercase'));
  if (!input) return false;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, 'HA10');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
});
console.log('code typed:', filled);
await new Promise((r) => setTimeout(r, 300));
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /^(تطبيق|Apply)$/.test((b.textContent || '').trim()));
  if (btn) btn.click();
});
await new Promise((r) => setTimeout(r, 1600));
const afterCode = await body();
const due = afterCode.match(/المطلوب\s*([\d.,]+)/) ?? afterCode.match(/Due\s*([\d.,]+)/);
console.log('code shown:', /HA10/.test(afterCode), '| due after code:', due ? due[1] : 'not found');
await page.screenshot({ path: '/tmp/qa-cashier-2-code.png' });

// Send it, and follow the order through the kitchen.
const sendClicked = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /إرسال الطلب|Send order|تأكيد الطلب/.test(b.textContent || ''));
  if (!btn) return false;
  btn.click();
  return true;
});
console.log('send clicked:', sendClicked);
await new Promise((r) => setTimeout(r, 3500));
const afterSend = await body();
console.log('notice after send:', afterSend.replace(/\s+/g, ' ').slice(0, 260));
const sendState = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /إرسال الطلب|Send order|تأكيد الطلب/.test(b.textContent || ''));
  return btn ? { disabled: btn.disabled, text: btn.textContent.trim() } : null;
});
console.log('send button:', JSON.stringify(sendState));
await page.screenshot({ path: '/tmp/qa-cashier-3-sent.png' });

const { rows } = await db.query(
  `select o.id, o.order_number, o.status, o.subtotal_minor, o.discount_minor, o.total_minor
     from orders o order by o.created_at desc limit 1`);
console.log('latest order:', JSON.stringify(rows[0]));
if (rows[0]) {
  const receipt = await page.goto(`${BASE}/print/receipt/${rows[0].id}`, { waitUntil: 'networkidle2' });
  console.log('receipt page:', receipt.status());
  await page.screenshot({ path: '/tmp/qa-receipt.png' });

  // The kitchen should see it on the barista's board.
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
  await page.evaluate(async (email, password) => {
    await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  }, 'barista.maadi@demo.local', PASSWORD);
  await page.goto(`${BASE}/kitchen`, { waitUntil: 'networkidle2' });
  await new Promise((r) => setTimeout(r, 2500));
  const kitchenText = await body();
  console.log('kitchen shows the order:', kitchenText.includes(String(rows[0].order_number)));
  await page.screenshot({ path: '/tmp/qa-kitchen.png' });
}

await browser.close();
await db.end();
