import { createHash } from 'node:crypto';
import pg from 'pg';
import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3000';
const TOKEN = 'verify-c-modifiers-token-0123456789';
const CUSTOMER_ID = '17e8fb4f-a8d0-4864-8d77-5b55d2475a53';
const PRODUCT_ID = '00000000-0000-4000-8000-000000000200';

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const { rows: [product] } = await client.query(
  `select p.id, p.name, p.name_ar, p.base_price_minor as price_minor, p.tenant_id
     from products p where p.id = $1`,
  [PRODUCT_ID],
);
const { rows: groups } = await client.query(
  `select g.id, g.name, g.name_ar, g.is_required, g.min_select, g.max_select
     from modifier_groups g join product_modifier_groups pmg on pmg.group_id = g.id
    where pmg.product_id = $1`,
  [PRODUCT_ID],
);
const { rows: modifiers } = await client.query(
  `select m.id, m.name, m.name_ar, m.price_delta_minor
     from modifiers m where m.group_id = any($1::uuid[])`,
  [groups.map((g) => g.id)],
);
console.log('product', JSON.stringify(product));
console.log('groups', JSON.stringify(groups));
console.log('modifiers', JSON.stringify(modifiers));

const extra = modifiers.find((m) => m.price_delta_minor > 0);
const hash = createHash('sha256').update(TOKEN).digest('hex');
await client.query(
  `insert into customer_sessions (tenant_id, customer_id, token_hash, expires_at)
   values ($1, $2, $3, now() + interval '3 hours')
   on conflict (token_hash) do update set expires_at = now() + interval '3 hours'`,
  [product.tenant_id, CUSTOMER_ID, hash],
);
const before = await client.query(
  `select coalesce(max(order_number),0) as n from orders where customer_id = $1`,
  [CUSTOMER_ID],
);

const names = (row) => [row.name, row.name_ar].filter(Boolean);

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 430, height: 900 },
});
const page = await browser.newPage();
await page.setCookie({ name: 'cms_customer', value: TOKEN, domain: 'localhost', path: '/' });
page.on('response', (res) => {
  if (res.status() >= 400) console.log('http', res.status(), res.url());
});
page.on('console', (msg) => {
  if (msg.type() === 'error') console.log('console error:', msg.text());
});

await page.goto(`${BASE}/c`, { waitUntil: 'networkidle2' });
await page.waitForSelector('button', { timeout: 20000 });
const lang = await page.evaluate(() => document.documentElement.lang);
console.log('page lang', lang);

/** Clicks the first button whose text contains one of the given names. */
async function clickByText(candidates, scope = 'button') {
  const clicked = await page.evaluate(
    (list, sel) => {
      const buttons = [...document.querySelectorAll(sel)];
      const hit = buttons.find((b) => list.some((name) => (b.textContent || '').includes(name)));
      if (!hit) return false;
      hit.scrollIntoView({ block: 'center' });
      hit.click();
      return true;
    },
    candidates,
    scope,
  );
  if (!clicked) throw new Error(`no button matched ${JSON.stringify(candidates)}`);
}

await clickByText(names(product));
await page.waitForSelector('[data-modifier-sheet]', { timeout: 10000 });
const sheetText = await page.evaluate(() => document.querySelector('[data-modifier-sheet]').innerText);
console.log('sheet groups shown:', /سكر|Sugar/.test(sheetText));
await page.screenshot({ path: '/tmp/cmod-1-sheet.png' });

const pressed = await page.evaluate(
  (id) => document.querySelector(`[data-modifier-option="${id}"]`).getAttribute('aria-pressed'),
  extra.id,
);
if (pressed !== 'true') {
  await page.click(`[data-modifier-option="${extra.id}"]`);
  await new Promise((r) => setTimeout(r, 400));
}
console.log('extra sugar selected:', await page.evaluate(
  (id) => document.querySelector(`[data-modifier-option="${id}"]`).getAttribute('aria-pressed'),
  extra.id,
));
const addLabel = await page.evaluate(() => document.querySelector('[data-add-line]').textContent);
console.log('add button after choosing:', JSON.stringify(addLabel));
await page.screenshot({ path: '/tmp/cmod-2-chosen.png' });

await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
await new Promise((r) => setTimeout(r, 400));
await page.screenshot({ path: '/tmp/cmod-3-sheet-dark.png' });
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
await new Promise((r) => setTimeout(r, 300));

await page.click('[data-add-line]');
await new Promise((r) => setTimeout(r, 700));
const cartText = await page.evaluate(() => document.querySelector('[data-confirm-order]').closest('section').innerText);
console.log('cart text:', JSON.stringify(cartText.replace(/\n/g, ' | ')));
await page.screenshot({ path: '/tmp/cmod-4-cart.png' });

await page.click('[data-confirm-order]');
await page.waitForFunction(
  () => /#\d{2,}/.test(document.body.innerText) && /طلبك|order/i.test(document.body.innerText),
  { timeout: 15000 },
);
await new Promise((r) => setTimeout(r, 1500));
const afterText = await page.evaluate(() => document.body.innerText);
const placedMatch = afterText.match(/#(\d{2,})/);
console.log('page shows order number:', placedMatch ? placedMatch[1] : 'NOT FOUND');
console.log('page shows 55.00:', /55[.,]00/.test(afterText));
await page.screenshot({ path: '/tmp/cmod-5-placed.png' });

await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
await new Promise((r) => setTimeout(r, 800));
await page.screenshot({ path: '/tmp/cmod-6-dark.png' });
await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'light' }]);
await page.evaluate(() => {
  const toggle = [...document.querySelectorAll('button')].find((b) => /^(EN|AR|English|عربي)$/i.test((b.textContent || '').trim()));
  if (toggle) toggle.click();
});
await new Promise((r) => setTimeout(r, 1500));
await page.screenshot({ path: '/tmp/cmod-7-other-lang.png' });
console.log('lang after toggle:', await page.evaluate(() => document.documentElement.lang));

await browser.close();

const { rows: [order] } = await client.query(
  `select o.id, o.order_number, o.status, o.total_minor, o.subtotal_minor, o.customer_name,
          o.source
     from orders o where o.customer_id = $1 and o.order_number > $2
    order by o.order_number desc limit 1`,
  [CUSTOMER_ID, before.rows[0].n],
);
console.log('order row', JSON.stringify(order));
if (order) {
  const { rows: items } = await client.query(
    `select product_name_snapshot, quantity, unit_price_minor, modifiers_total_minor, line_total_minor,
            modifiers_snapshot
       from order_items where order_id = $1`,
    [order.id],
  );
  console.log('items', JSON.stringify(items));
}
await client.end();
