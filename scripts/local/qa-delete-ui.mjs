import pg from 'pg';
import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { rows } = await db.query(`select name from products where name like 'QA UI%' order by created_at desc limit 1`);
const target = rows[0]?.name;
console.log('deleting via the screen:', target);

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1200 } });
const page = await browser.newPage();
page.on('dialog', (d) => { console.log('native dialog:', d.message().slice(0, 60)); void d.accept(); });
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password }) });
}, process.env.SEED_PASSWORD ?? 'CafeDemo12345');
await page.goto(`${BASE}/admin/menu`, { waitUntil: 'domcontentloaded' });
await sleep(2500);
const clicked = await page.evaluate((name) => {
  const item = [...document.querySelectorAll('li')].find((li) => (li.textContent || '').includes(name) && !li.querySelector('ul'));
  if (!item) return 'row missing';
  const btn = [...item.querySelectorAll('button')].find((b) => /^×$|حذف|Delete/.test((b.textContent || '').trim()));
  if (!btn) return 'no delete button';
  btn.click();
  return 'clicked';
}, target).catch((e) => `eval ${e.message.slice(0, 50)}`);
console.log('click:', clicked);
await sleep(1200);
const confirmed = await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /^(احذف|حذف|Delete|نعم|تأكيد|موافق)/.test((b.textContent || '').trim()));
  if (!btn) return 'no dialog';
  btn.click();
  return 'confirmed';
}).catch((e) => `eval ${e.message.slice(0, 50)}`);
console.log('confirm:', confirmed);
await sleep(3000);
const { rows: left } = await db.query(`select 1 from products where name = $1`, [target]);
console.log('gone from the database:', left.length === 0);
await browser.close();
await db.end();
