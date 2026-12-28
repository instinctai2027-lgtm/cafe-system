import { createHash } from 'node:crypto';
import pg from 'pg';
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3000';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const TOKEN = 'qa-c-token-0123456789abcdef';
const { rows: cust } = await db.query(`select id, tenant_id, name from customers order by created_at desc limit 1`);
const customer = cust[0];
await db.query(
  `insert into customer_sessions (tenant_id, customer_id, token_hash, expires_at)
   values ($1,$2,$3, now() + interval '3 hours')
   on conflict (token_hash) do update set expires_at = now() + interval '3 hours'`,
  [customer.tenant_id, customer.id, createHash('sha256').update(TOKEN).digest('hex')],
);
console.log('customer session for', customer.name);

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 430, height: 900 } });
const page = await browser.newPage();
page.on('response', (r) => { if (r.status() >= 500) console.log('http', r.status(), r.url().slice(0, 70)); });
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 120)));
await page.setCookie({ name: 'cms_customer', value: TOKEN, domain: 'localhost', path: '/' });
await page.goto(`${BASE}/c`, { waitUntil: 'networkidle2' });
const body = () => page.evaluate(() => document.body.innerText);

// Espresso with its required choice.
await page.evaluate(() => {
  const b = [...document.querySelectorAll('button')].find((x) => (x.textContent || '').includes('إسبريسو'));
  if (b) b.click();
});
await new Promise((r) => setTimeout(r, 800));
const sheet = await page.$('[data-modifier-sheet]');
console.log('choices sheet:', Boolean(sheet));
await page.evaluate(() => { const add = document.querySelector('[data-add-line]'); if (add) add.click(); });
await new Promise((r) => setTimeout(r, 700));

// Discount code on the customer page.
const codeFilled = await page.evaluate(() => {
  const input = [...document.querySelectorAll('input')].find((i) => (i.placeholder || '').match(/كود|code/i) || (i.className || '').includes('uppercase'));
  if (!input) return false;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, 'HA10');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
});
console.log('code typed on /c:', codeFilled);
await new Promise((r) => setTimeout(r, 400));
await page.screenshot({ path: '/tmp/qa-c-1-cart.png' });

await page.evaluate(() => { const b = document.querySelector('[data-confirm-order]'); if (b) b.click(); });
await new Promise((r) => setTimeout(r, 4000));
const afterText = await body();
console.log('placed:', /#\d+/.test(afterText), '| total 40.50:', /40[.,]50/.test(afterText), '| error:', /خطأ|تعذّر|مش/i.test(afterText));
await page.screenshot({ path: '/tmp/qa-c-2-placed.png' });

const { rows: order } = await db.query(
  `select o.order_number, o.total_minor, o.discount_minor, o.status from orders o
    where o.customer_id = $1 order by o.created_at desc limit 1`, [customer.id]);
console.log('order row:', JSON.stringify(order[0]));

// The status page the receipt's QR opens.
const { rows: tok } = await db.query(`select id from orders where customer_id = $1 order by created_at desc limit 1`, [customer.id]);
const statusRes = await fetch(`${BASE}/o/${tok[0].id}`, { redirect: 'manual' });
console.log('/o page (unsigned id, should 404):', statusRes.status);

await browser.close();
await db.end();
