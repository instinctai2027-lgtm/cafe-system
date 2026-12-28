import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3100';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 950 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 160)));
page.on('console', (m) => { if (m.type() === 'error') console.log('console', m.text().slice(0, 160)); });
page.on('response', (r) => { if (r.url().includes('/api/orders')) console.log('api', r.status(), r.url().slice(0, 130)); });
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async () => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'barista.maadi@demo.local', password: 'CafeDemo12345' }) });
});
await page.goto(`${BASE}/kitchen?branch=00000000-0000-4000-8000-000000000010`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 8000));
const text = await page.evaluate(() => document.body.innerText.replace(/\n+/g, ' | ').slice(0, 700));
console.log('BOARD:', text);
await browser.close();
