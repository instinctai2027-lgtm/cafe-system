import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1000 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 100)));
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password }) });
}, process.env.SEED_PASSWORD ?? 'CafeDemo12345');
const res = await page.goto(`${BASE}/admin/menu`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2500));
console.log('status', res.status(), 'url', page.url().replace(BASE, ''));
console.log('text:', (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 300));
await page.screenshot({ path: '/tmp/qa-menu-probe.png' });
await browser.close();
