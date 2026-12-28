import pg from 'pg';
import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { rows } = await db.query(`select id, order_number from orders order by created_at desc limit 1`);
const order = rows[0];
const { rows: u } = await db.query(`select email from users where email = 'cashier.maadi@demo.local'`);

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 302, height: 1200 } });
const page = await browser.newPage();
await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
await page.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.maadi@demo.local', password }) });
}, process.env.SEED_PASSWORD ?? 'CafeDemo12345');
await page.goto(`${BASE}/print/receipt/${order.id}`, { waitUntil: 'networkidle2' });
await page.emulateMediaType('print');
await new Promise((r) => setTimeout(r, 500));
const report = await page.evaluate(() => {
  const boxes = [...document.querySelectorAll('img, svg, canvas')].map((el) => {
    const box = el.getBoundingClientRect();
    return {
      tag: el.tagName.toLowerCase(),
      w: Math.round(box.width),
      h: Math.round(box.height),
      src: (el.getAttribute('src') ?? '').slice(0, 30),
      cls: (el.getAttribute('class') ?? '').slice(0, 40),
    };
  });
  return { boxes, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 260) };
});
console.log('print media boxes:', JSON.stringify(report.boxes));
console.log('receipt text:', report.text);
await page.screenshot({ path: '/tmp/qa-receipt-print.png', fullPage: true });
await browser.close();
await db.end();
