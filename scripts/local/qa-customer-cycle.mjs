import { createHash, createHmac } from 'node:crypto';
import pg from 'pg';
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3100';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const TOKEN = 'qa-c2-token-0123456789abcdef';
const { rows: cust } = await db.query(`select id, tenant_id, name from customers order by created_at desc limit 1`);
const customer = cust[0];
await db.query(
  `insert into customer_sessions (tenant_id, customer_id, token_hash, expires_at)
   values ($1,$2,$3, now() + interval '3 hours')
   on conflict (token_hash) do update set expires_at = now() + interval '3 hours'`,
  [customer.tenant_id, customer.id, createHash('sha256').update(TOKEN).digest('hex')],
);

// The item whose option carries its own price, and the price it should show.
const { rows: priced } = await db.query(`
  select p.id, coalesce(p.name_ar, p.name) as name, p.base_price_minor,
         m.id as modifier_id, coalesce(m.name_ar, m.name) as modifier_name,
         m.price_delta_minor as default_minor, pmp.price_delta_minor as item_minor
    from product_modifier_prices pmp
    join products p on p.id = pmp.product_id
    join modifiers m on m.id = pmp.modifier_id
   order by pmp.updated_at desc
   limit 1`);
const item = priced[0];
console.log('priced option:', JSON.stringify(item));

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 430, height: 950 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 120)));
await page.setCookie({ name: 'cms_customer', value: TOKEN, domain: 'localhost', path: '/' });
await page.goto(`${BASE}/c`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2500));

const onMenu = await page.evaluate((name) => document.body.innerText.includes(name), item.name);
await page.evaluate((name) => {
  const button = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes(name));
  if (button) button.click();
}, item.name);
await new Promise((r) => setTimeout(r, 1200));
const sheetText = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const showsItemPrice = sheetText.includes((item.item_minor / 100).toFixed(2));
const showsDefaultPrice = sheetText.includes((item.default_minor / 100).toFixed(2));
console.log('item on the customer menu:', onMenu, '| sheet shows the item price', (item.item_minor / 100).toFixed(2), ':', showsItemPrice, '| shows the group default', (item.default_minor / 100).toFixed(2), ':', showsDefaultPrice);
await page.screenshot({ path: '/downloads/qa-c-option-price.png' });

// Choose the priced option the way a customer would, then add the line.
const chose = await page.evaluate((name) => {
  const labels = [...document.querySelectorAll('label, button')].filter((el) => (el.textContent || '').includes(name) && (el.textContent || '').includes('+'));
  const target = labels[labels.length - 1];
  if (!target) return false;
  target.click();
  return true;
}, item.modifier_name);
await new Promise((r) => setTimeout(r, 600));
console.log('chose the priced option:', chose);
await page.evaluate(() => { const add = document.querySelector('[data-add-line]'); if (add) add.click(); });
await new Promise((r) => setTimeout(r, 900));
await page.evaluate(() => { const b = document.querySelector('[data-confirm-order]'); if (b) b.click(); });
await new Promise((r) => setTimeout(r, 4500));
const placedText = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const number = /#(\d+)/.exec(placedText)?.[1] ?? null;
console.log('placed:', number, '| shows the priced total:', placedText.includes(((item.base_price_minor + item.item_minor) / 100).toFixed(2)));
await page.screenshot({ path: '/downloads/qa-c-placed.png' });

const { rows: order } = await db.query(
  `select o.id, o.order_number, o.total_minor, o.status,
          (select json_agg(json_build_object('station', oi.station, 'total', oi.line_total_minor, 'modifiers', oi.modifiers_snapshot))
             from order_items oi where oi.order_id = o.id) as items
     from orders o where o.customer_id = $1 order by o.created_at desc limit 1`,
  [customer.id],
);
console.log('order in the database:', JSON.stringify(order[0]));

// The status page the receipt's code opens.
const SECRET = process.env.ORDER_TOKEN_SECRET ?? process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? 'development-order-token-secret';
const orderId = order[0].id;
const signature = createHmac('sha256', SECRET).update(`order-status:${orderId}`).digest('base64url').slice(0, 20);
const token = `${orderId}.${signature}`;
const statusPage = await browser.newPage();
await statusPage.setViewport({ width: 430, height: 950 });
await statusPage.goto(`${BASE}/o/${token}`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2500));
const statusText = await statusPage.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
console.log('/o by token shows the order:', statusText.includes(`#${order[0].order_number}`), '| text:', statusText.slice(0, 140));
await statusPage.screenshot({ path: '/downloads/qa-o-status.png' });

await browser.close();
await db.end();
