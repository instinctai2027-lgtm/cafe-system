import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3100';
const B = '00000000-0000-4000-8000-000000000010';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 950 } });
async function open(url) {
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  await page.evaluate(async () => {
    await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'barista.maadi@demo.local', password: 'CafeDemo12345' }) });
  });
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.bringToFront();
  await new Promise((r) => setTimeout(r, 5000));
  return page;
}
const k = await open(`${BASE}/kitchen?branch=${B}`);
await k.screenshot({ path: '/downloads/qa-kitchen-e2e.png' });
const b = await open(`${BASE}/kitchen?station=BAR&branch=${B}`);
await b.screenshot({ path: '/downloads/qa-bar-e2e.png' });
console.log('KITCHEN:', (await k.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 300));
console.log('BAR:', (await b.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 300));
await browser.close();
