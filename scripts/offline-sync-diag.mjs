import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';
const BRANCH = '00000000-0000-4000-8000-000000000010';
const res = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'waiter.maadi@demo.local', password: (process.env.SEED_PASSWORD ?? '') }),
});
const token = /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 1000 });
await page.setCookie({ name: 'cms_lang', value: 'ar', domain: '127.0.0.1', path: '/' });
await page.setCookie({ name: 'cms_session', value: token, domain: '127.0.0.1', path: '/' });
await page.goto(`${BASE}/waiter`, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 1200));

async function dump() {
  return page.evaluate(async () => {
    const open = indexedDB.open('cafe-ops-outbox');
    const db = await new Promise((resolve, reject) => { open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error); });
    if (!db.objectStoreNames.contains('entries')) return [];
    const tx = db.transaction('entries', 'readonly');
    const all = await new Promise((resolve, reject) => {
      const request = tx.objectStore('entries').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return all.map((e) => ({ status: e.status, attempts: e.attempts, err: [e.lastErrorCode, e.lastErrorMessage].filter(Boolean).join(':') || null }));
  });
}

await page.setOfflineMode(true);
await page.evaluate(() => window.dispatchEvent(new Event('offline')));
await page.evaluate(() => {
  const buttons = [...document.querySelectorAll('button')];
  buttons.find((b) => /Espresso|إسبريسو/.test(b.textContent ?? ''))?.click();
});
await new Promise((r) => setTimeout(r, 500));
await page.evaluate(() => {
  const modal = document.querySelector('.fixed.inset-0');
  [...(modal?.querySelectorAll('button') ?? [])].find((b) => /ضيف|Add/i.test(b.textContent ?? ''))?.click();
});
await new Promise((r) => setTimeout(r, 400));
await page.evaluate(() => {
  [...document.querySelectorAll('button')].find((b) => /ابعت|Send order/i.test(b.textContent ?? ''))?.click();
});
await new Promise((r) => setTimeout(r, 800));
console.log('after offline submit:', JSON.stringify(await dump()));

await page.setOfflineMode(false);
await page.evaluate(() => window.dispatchEvent(new Event('online')));
for (let second = 1; second <= 15; second += 1) {
  await new Promise((r) => setTimeout(r, 1000));
  const entries = await dump();
  console.log(`t+${second}s`, JSON.stringify(entries));
  if (entries.every((e) => e.status !== 'pending')) break;
}
const list = await fetch(`${BASE}/api/orders?branchId=${BRANCH}&status=SUBMITTED,IN_PREP,READY,SERVED`, { headers: { cookie: `cms_session=${token}` } });
const body = await list.json();
console.log('orders:', (body?.data?.orders ?? []).length);
await browser.close();
