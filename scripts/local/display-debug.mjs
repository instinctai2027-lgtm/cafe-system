import pg from 'pg';
import puppeteer from 'puppeteer-core';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const { rows } = await c.query(
  `select u.id, u.display_token from users u join user_branches ub on ub.user_id = u.id
    where u.display_token is not null and ub.branch_id = '00000000-0000-4000-8000-000000000010' limit 1`);
const cashier = rows[0];
const token = cashier.display_token;
const res = await fetch(`http://localhost:3000/api/display/state?token=${encodeURIComponent(token)}`);
console.log('api now', res.status, (await res.text()).slice(0, 300));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 800, height: 1000 } });
const page = await browser.newPage();
page.on('response', (r) => { if (r.url().includes('/api/')) console.log('http', r.status(), r.url().slice(0, 90)); });
page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text().slice(0, 160)); });
await page.goto(`http://localhost:3000/display/${token}`, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 3000));
console.log('lang', await page.evaluate(() => document.documentElement.lang));
console.log('text', JSON.stringify((await page.evaluate(() => document.body.innerText)).slice(0, 300)));
await page.screenshot({ path: '/tmp/disp-debug.png' });
await browser.close();
await c.end();
