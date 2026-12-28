import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';
const res = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'waiter.maadi@demo.local', password: (process.env.SEED_PASSWORD ?? '') }),
});
const token = /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
await page.setViewport({ width: 1280, height: 1000 });
await page.setCookie({ name: 'cms_lang', value: 'ar', domain: '127.0.0.1', path: '/' });
await page.setCookie({ name: 'cms_session', value: token, domain: '127.0.0.1', path: '/' });

await page.goto(`${BASE}/waiter`, { waitUntil: 'networkidle2', timeout: 25000 });
await new Promise((r) => setTimeout(r, 1200));

// Go offline the way a dropped connection does, not just by failing requests.
await page.setOfflineMode(true);
await page.evaluate(() => window.dispatchEvent(new Event('offline')));
await new Promise((r) => setTimeout(r, 300));

// Add one product to the cart and send it while offline.
await page.evaluate(() => {
  const buttons = [...document.querySelectorAll('button')];
  const product = buttons.find((b) => /Espresso|إسبريسو/.test(b.textContent ?? ''));
  if (product) product.click();
});
await new Promise((r) => setTimeout(r, 500));
await page.evaluate(() => {
  const buttons = [...document.querySelectorAll('button')];
  const send = buttons.find((b) => /إرسال|Send order/i.test(b.textContent ?? ''));
  if (send) send.click();
});
await new Promise((r) => setTimeout(r, 1200));
await page.screenshot({ path: '/downloads/screens/ar-waiter-offline-queued.png' });
const queued = await page.evaluate(() => document.body.innerText);
console.log('queued banner:', /قيد|في الانتظار|queued|pending|هيتبعت/i.test(queued));

// Back online: the outbox should flush on its own.
await page.setOfflineMode(false);
await page.evaluate(() => window.dispatchEvent(new Event('online')));
await new Promise((r) => setTimeout(r, 3500));
await page.screenshot({ path: '/downloads/screens/ar-waiter-offline-synced.png' });
const after = await page.evaluate(() => document.body.innerText);
console.log('still queued after reconnect:', /هيتبعت|في الانتظار|queued/i.test(after));

const list = await fetch(`${BASE}/api/orders?branchId=00000000-0000-4000-8000-000000000010&status=SUBMITTED,IN_PREP,READY,SERVED`, {
  headers: { cookie: `cms_session=${token}` },
});
const body = await list.json();
const newest = (body?.data?.orders ?? []).slice(0, 3).map((o) => ({ n: o.orderNumber, items: o.items?.length, total: o.totalMinor }));
console.log('orders now:', JSON.stringify(newest));
console.log('errors:', JSON.stringify(errors.slice(0, 3)));
await browser.close();
