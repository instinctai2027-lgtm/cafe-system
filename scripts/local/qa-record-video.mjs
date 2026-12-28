import puppeteer from 'puppeteer-core';
import { mkdirSync, rmSync, readFileSync } from 'node:fs';
import pg from 'pg';

const BASE = 'http://127.0.0.1:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const FRAMES = '/tmp/video-frames';
rmSync(FRAMES, { recursive: true, force: true });
mkdirSync(FRAMES, { recursive: true });

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--hide-scrollbars', '--force-device-scale-factor=1'],
  defaultViewport: { width: 1280, height: 800 },
});

const login = async (page, email) => {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  const status = await page.evaluate(async (who) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: who, password: 'Demo1234!' }),
    });
    return res.status;
  }, email);
  if (status !== 200) throw new Error(`login ${email} ${status}`);
};

// A clean board, so the recording shows the one order it is about. The station
// list is the work still to do, so parking the day's test tickets as served is
// what empties it - cancelling a paid bill is refused on purpose.
const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
const parked = (await client.query(`select id from orders where status in ('SUBMITTED','IN_PREP','READY','PAID')`)).rows.map((r) => r.id);
if (parked.length > 0) {
  await client.query(`update order_items set status='SERVED', updated_at=now() where order_id = any($1::uuid[])`, [parked]);
  await client.query(`update orders set status='SERVED', updated_at=now() where id = any($1::uuid[])`, [parked]);
}
await client.end();
console.log('parked as served:', parked.length);

const clearLogin = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'manager.maadi@demo.local', password: 'Demo1234!' }),
});
const clearCookie = clearLogin.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
let cleared = 0;
for (let pass = 0; pass < 6; pass += 1) {
  const board = await fetch(`${BASE}/api/orders?branchId=${ids.branchId}&status=SUBMITTED,IN_PREP,READY,PAID`, { headers: { cookie: clearCookie } });
  const list = (await board.json())?.data?.orders ?? [];
  if (list.length === 0) break;
  for (const order of list) {
    await fetch(`${BASE}/api/orders/${order.id}/status`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: clearCookie },
      body: JSON.stringify({ to: 'CANCELLED', reason: 'QA: clearing the board for the recording', managerPin: '2468' }),
    });
    cleared += 1;
  }
}
console.log('cleared open tickets:', cleared);

const failures = [];
const watch = (page, who) => {
  page.on('response', async (res) => {
    if (res.status() >= 400 && res.url().includes('/api/')) {
      let body = '';
      try { body = (await res.text()).slice(0, 200); } catch { /* body gone */ }
      failures.push(`${who} ${res.status()} ${res.request().method()} ${new URL(res.url()).pathname} ${body}`);
    }
  });
};

const kitchenContext = await browser.createBrowserContext();
const kitchen = await kitchenContext.newPage();
watch(kitchen, 'kitchen');
await login(kitchen, 'barista.maadi@demo.local');
await kitchen.goto(`${BASE}/kitchen?branch=${ids.branchId}`, { waitUntil: 'domcontentloaded' });

const barContext = await browser.createBrowserContext();
const bar = await barContext.newPage();
watch(bar, 'bar');
await login(bar, 'barista.maadi@demo.local');
await bar.goto(`${BASE}/kitchen?station=BAR&branch=${ids.branchId}`, { waitUntil: 'domcontentloaded' });

const tillContext = await browser.createBrowserContext();
const till = await tillContext.newPage();
watch(till, 'till');
await login(till, 'cashier.maadi@demo.local');
await till.goto(`${BASE}/cashier`, { waitUntil: 'domcontentloaded' });
await wait(2500);

let active = till;
let frame = 0;
let capturing = true;
const started = Date.now();
const capture = (async () => {
  while (capturing) {
    try {
      await active.screenshot({ path: `${FRAMES}/frame${String(frame).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 70 });
      frame += 1;
    } catch { /* a frame in flight during a navigation */ }
    await wait(120);
  }
})();

// 1. The till: find the customer by phone, take cash, add the two items, send.
await till.bringToFront();
await wait(700);
const typedPhone = await till.evaluate(() => {
  const input = [...document.querySelectorAll('input')].find((i) => i.placeholder === '01xxxxxxxxx');
  if (!input) return false;
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  setter.call(input, '01112223344');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
});
await wait(1800);
const pickedCustomer = await till.evaluate(() => {
  const button = [...document.querySelectorAll('button')].find((b) => /Karim/.test(b.textContent || ''));
  if (!button) return false;
  button.click();
  return true;
});
await wait(900);
const pickedCash = await till.evaluate(() => {
  const button = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'كاش');
  if (!button) return false;
  button.click();
  return true;
});
await wait(600);

const addedKitchen = await till.evaluate((name) => {
  const button = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes(name));
  if (!button) return false;
  button.click();
  return true;
}, ids.kitchenProductName);
await wait(1000);
await till.evaluate(() => { const add = document.querySelector('[data-add-line]'); if (add) add.click(); });
await wait(900);
const addedBar = await till.evaluate((name) => {
  const button = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').includes(name));
  if (!button) return false;
  button.click();
  return true;
}, ids.barProductName);
await wait(1000);
await till.evaluate(() => { const add = document.querySelector('[data-add-line]'); if (add) add.click(); });
await wait(1200);

const submitted = await till.evaluate(() => {
  const button = [...document.querySelectorAll('button')].find((b) => /إرسال الطلب|Send order/.test(b.textContent || ''));
  if (!button) return 'no submit button';
  button.click();
  return 'clicked';
});
await wait(5000);
const tillText = await till.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
console.log('customer typed:', typedPhone, '| customer picked:', pickedCustomer, '| cash:', pickedCash);
console.log('added kitchen:', addedKitchen, '| added bar:', addedBar, '| submit:', submitted);
console.log('till banner:', tillText.slice(0, 200));
const sentNumber = /#(\d+)/.exec(tillText)?.[1] ?? null;
console.log('order number on the till:', sentNumber);

// 2. The kitchen board, already open, takes the ticket by itself.
await kitchen.bringToFront();
active = kitchen;
await wait(6000);
// The kitchen takes the ticket: one tap, and the ticket moves to "in preparation".
const kitchenStarted = await kitchen.evaluate(() => {
  const button = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'ابدأ');
  if (!button) return false;
  button.click();
  return true;
});
await wait(4000);
console.log('kitchen tapped start:', kitchenStarted);

// 3. The bar board, its own item only.
await bar.bringToFront();
active = bar;
await wait(8000);

const kitchenText = await kitchen.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const barText = await bar.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const kitchenNumber = /#(\d+)/.exec(kitchenText)?.[1] ?? null;
const barNumber = /#(\d+)/.exec(barText)?.[1] ?? null;
console.log('kitchen excerpt:', (kitchenText.match(/#\d+/g) || []).slice(0,4).join(' '), '| sandwich on it:', kitchenText.includes(ids.kitchenProductName));
console.log('bar ticket:', barNumber, '| espresso on it:', barText.includes(ids.barProductName), '| bar leaks the sandwich:', barText.includes(ids.kitchenProductName));

console.log('api failures:', failures.length ? failures.join(' || ') : 'none');
capturing = false;
await capture;
console.log('frames:', frame, 'in', Math.round((Date.now() - started) / 1000), 's');
await browser.close();
