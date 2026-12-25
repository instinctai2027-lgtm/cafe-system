import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';
const BRANCH = '00000000-0000-4000-8000-000000000010';
const res = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'waiter.maadi@demo.local', password: 'Demo#Pass1' }),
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
    return all.map((e) => ({
      key: e.idempotencyKey,
      status: e.status,
      attempts: e.attempts,
      endpoint: e.endpoint,
      body: e.body?.body ?? e.payload?.body ?? null,
    }));
  });
}

async function queue() {
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => /Espresso|إسبريسو/.test(b.textContent ?? ''))?.click();
  });
  await new Promise((r) => setTimeout(r, 450));
  await page.evaluate(() => {
    const modal = document.querySelector('.fixed.inset-0');
    [...(modal?.querySelectorAll('button') ?? [])].find((b) => /ضيف|Add/i.test(b.textContent ?? ''))?.click();
  });
  await new Promise((r) => setTimeout(r, 400));
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => /ابعت|Send order/i.test(b.textContent ?? ''))?.click();
  });
  await new Promise((r) => setTimeout(r, 800));
}

async function waitSettled(limitSeconds = 30) {
  for (let second = 0; second < limitSeconds; second += 1) {
    const entries = await dump();
    if (entries.length > 0 && entries.every((e) => e.status !== 'pending')) return { entries, seconds: second };
    await new Promise((r) => setTimeout(r, 1000));
  }
  return { entries: await dump(), seconds: limitSeconds };
}

// --- 1. Two orders with the network down.
await page.setOfflineMode(true);
await page.evaluate(() => window.dispatchEvent(new Event('offline')));
await queue();
await queue();
const offline = await dump();
console.log('QUEUED', JSON.stringify(offline.map((e) => e.key)));
const badge = await page.evaluate(() => document.body.innerText.match(/[0-9]+/g)?.join(',') ?? '');
await page.screenshot({ path: '/downloads/screens/ar-offline-queued.png' });

// --- 2. Back online: both should land once, in the order they were queued.
await page.setOfflineMode(false);
await page.evaluate(() => window.dispatchEvent(new Event('online')));
const settled = await waitSettled();
console.log('SETTLED_AFTER_SECONDS', settled.seconds, JSON.stringify(settled.entries.map((e) => e.status)));
await page.screenshot({ path: '/downloads/screens/ar-offline-synced.png' });

// --- 3. Response lost after the server committed: replay the same payload from
// Node with the same idempotency key, then let the browser retry too.
await page.setOfflineMode(true);
await page.evaluate(() => window.dispatchEvent(new Event('offline')));
await queue();
const all = await dump();
const known = new Set(offline.map((e) => e.key));
const midFlight = all.find((e) => !known.has(e.key));
console.log('MIDFLIGHT_KEY', midFlight?.key);
const body = typeof midFlight.body === 'string' ? JSON.parse(midFlight.body) : midFlight.body;
const replay = await fetch(`${BASE}${midFlight.endpoint}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'idempotency-key': midFlight.key, cookie: `cms_session=${token}` },
  body: JSON.stringify(body),
});
console.log('SERVER_FIRST_ATTEMPT', replay.status);

await page.setOfflineMode(false);
await page.evaluate(() => window.dispatchEvent(new Event('online')));
const settled2 = await waitSettled();
console.log('MIDFLIGHT_SETTLED_AFTER', settled2.seconds, JSON.stringify(settled2.entries.map((e) => e.status)));
await page.screenshot({ path: '/downloads/screens/ar-offline-midflight.png' });
console.log('KEYS', JSON.stringify([...offline.map((e) => e.key), midFlight.key]));
await browser.close();
