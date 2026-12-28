import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 900, height: 1000 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 100)));
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'waiter.maadi@demo.local', password }) });
}, process.env.SEED_PASSWORD ?? 'CafeDemo12345');
await page.goto(`${BASE}/waiter`, { waitUntil: 'domcontentloaded' });
await sleep(3000);
console.log('online: table cards visible:', /T1|طاولة|متاحة/.test(await page.evaluate(() => document.body.innerText)));

await page.setOfflineMode(true);
await sleep(500);
const offlineReload = await page.reload({ waitUntil: 'domcontentloaded' }).then((r) => r?.status() ?? 0).catch((e) => `error ${e.message.slice(0, 40)}`);
await sleep(2000);
const offlineText = await page.evaluate(() => document.body.innerText).catch(() => '');
console.log('offline reload status:', offlineReload);
console.log('offline page still shows the floor:', /T1|متاحة|طاولة/.test(offlineText));
console.log('offline banner shown:', /أوفلاين|offline|غير متصل|بدون نت/i.test(offlineText));
await page.screenshot({ path: '/tmp/qa-offline.png' });

await page.setOfflineMode(false);
await sleep(1000);
await browser.close();
