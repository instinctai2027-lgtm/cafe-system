import pg from 'pg';
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

const login = async (email) => {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'CafeDemo12345' }) });
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
};
const cashier = await login('cashier.maadi@demo.local');
// Take the calls left open by earlier runs out of the way, so this one is new.
const open = await fetch(`${BASE}/api/manager-calls?branch=${ids.branchId}`, { headers: { cookie: cashier } });
const openBody = await open.json();
for (const call of openBody?.data?.calls ?? []) {
  if (call.status === 'OPEN') {
    await fetch(`${BASE}/api/manager-calls`, { method: 'PATCH', headers: { 'content-type': 'application/json', cookie: cashier }, body: JSON.stringify({ callId: call.id }) });
  }
}
// A call can only follow the last one by a minute; wait it out.
await new Promise((r) => setTimeout(r, 62_000));
const raised = await fetch(`${BASE}/api/manager-calls`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: cashier },
  body: JSON.stringify({ branchId: ids.branchId }),
});
console.log('manager call raised:', raised.status, (await raised.text()).slice(0, 100));

const { rows: staff } = await db.query(`select full_name, display_token from users where email = 'cashier.maadi@demo.local'`);
const displayToken = staff[0]?.display_token;
console.log('display token present:', Boolean(displayToken), '| staff name:', staff[0]?.full_name);

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1200, height: 800 } });
const sessionCookies = cashier.split('; ').map((pair) => {
  const [name, ...rest] = pair.split('=');
  return { name, value: rest.join('='), domain: 'localhost', path: '/' };
});
const display = await browser.newPage();
await display.setCookie(...sessionCookies);
await display.goto(`${BASE}/display/${displayToken}`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 5000));
const displayText = await display.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const firstName = (staff[0]?.full_name ?? '').split(' ')[0];
console.log('display shows the call:', /تم طلب المدير/.test(displayText), '| leaks the employee name:', firstName ? displayText.includes(firstName) : 'n/a');
console.log('display text:', displayText.slice(0, 160));
await display.screenshot({ path: '/downloads/qa-display-call.png' });

// The receipt of the order that was edited earlier (#31): new lines and the marker.
const { rows: edited } = await db.query(`
  select o.id, o.order_number, o.edit_count from orders o
   where o.edit_count > 0 and o.status = 'PAID'
   order by o.updated_at desc limit 1`);
const receipt = await browser.newPage();
await receipt.setCookie(...sessionCookies);
await receipt.emulateMediaType('print');
await receipt.setViewport({ width: 380, height: 900 });
await receipt.goto(`${BASE}/print/receipt/${edited[0].id}`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2500));
const receiptText = await receipt.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
console.log('receipt for order', edited[0].order_number, '| shows the marker:', /معدل/.test(receiptText), '| text:', receiptText.slice(0, 200));
await receipt.screenshot({ path: '/downloads/qa-receipt-edited.png', fullPage: true });

await browser.close();
await db.end();
