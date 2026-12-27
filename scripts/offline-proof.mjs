import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';

/**
 * Proves the offline claim on a real browser against a real server.
 *
 * The waiter screen is table-first: `/waiter` is the floor, and the composer
 * with the products lives on `/waiter/<tableId>`. This script opens a table
 * directly, so it drives the same screen a waiter taps.
 *
 *   1. two orders with the network down: both are written to IndexedDB, the
 *      badge counts them, nothing reaches the server;
 *   2. the network returns: both land, once each, in the order they were taken;
 *   3. a duplicate scan in the database finds one row per idempotency key;
 *   4. the mid-flight case: the response is lost after the server committed, the
 *      same key is replayed from Node, and the tablet's own retry still settles
 *      on the single order the server already has.
 *
 * Exit code 0 means every check passed; 1 means at least one did not.
 */

const BASE = process.env.BASE ?? 'http://127.0.0.1:3100';
const BRANCH = '00000000-0000-4000-8000-000000000010'; // Maadi
const TABLE = '00000000-0000-4000-8000-000000000600'; // Maadi T1
const SCREENS = '/downloads/screens';

const failures = [];
function check(label, condition, detail = '') {
  const ok = Boolean(condition);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  ${detail}` : ''}`);
  if (!ok) failures.push(label);
  return ok;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Standalone node scripts do not load `.env`; the duplicate scan needs it. */
function databaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const raw = readFileSync(new URL('../.env', import.meta.url), 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const match = /^\s*DATABASE_URL\s*=\s*(.+?)\s*$/.exec(line);
    if (match) return match[1].replace(/^["']|["']$/g, '');
  }
  throw new Error('DATABASE_URL is not set and .env has no DATABASE_URL');
}

const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'waiter.maadi@demo.local', password: (process.env.SEED_PASSWORD ?? '') }),
});
if (!login.ok) throw new Error(`waiter login failed: ${login.status}`);
const token = /cms_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')?.[1];
if (!token) throw new Error('waiter login returned no session cookie');

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1280, height: 1000 });
await page.setCookie({ name: 'cms_lang', value: 'ar', domain: '127.0.0.1', path: '/' });
await page.setCookie({ name: 'cms_session', value: token, domain: '127.0.0.1', path: '/' });

await page.goto(`${BASE}/waiter/${TABLE}?branch=${BRANCH}`, { waitUntil: 'networkidle2' });
await sleep(1200);

const onTableScreen = await page.evaluate(() => Boolean(document.querySelector('aside')));
check('composer is on the table screen', onTableScreen, `/waiter/${TABLE.slice(-3)}`);

/** Everything the tablet has queued, straight out of IndexedDB. */
async function dump() {
  return page.evaluate(async () => {
    const open = indexedDB.open('cafe-ops-outbox');
    const db = await new Promise((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    if (!db.objectStoreNames.contains('entries')) return [];
    const tx = db.transaction('entries', 'readonly');
    const all = await new Promise((resolve, reject) => {
      const request = tx.objectStore('entries').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    return all.map((entry) => ({
      key: entry.idempotencyKey,
      status: entry.status,
      attempts: entry.attempts,
      endpoint: entry.endpoint,
      errorCode: entry.lastErrorCode ?? null,
      errorMessage: entry.lastErrorMessage ?? null,
      payload: entry.payload,
    }));
  });
}

/** The badge in the header: the amber button counts the queue, the green one says all sent. */
async function badge() {
  return page.evaluate(() => {
    const queued = document.querySelector('button[class*="bg-amber-100"]');
    const refused = document.querySelector('button[class*="bg-red-100"]');
    const sent = document.querySelector('span[class*="bg-emerald-50"]');
    if (queued) {
      const match = /([0-9]+)/.exec(queued.textContent ?? '');
      return { queued: match ? Number(match[1]) : null, refused: 0, text: (queued.textContent ?? '').trim() };
    }
    if (refused) {
      const match = /([0-9]+)/.exec(refused.textContent ?? '');
      return { queued: 0, refused: match ? Number(match[1]) : null, text: (refused.textContent ?? '').trim() };
    }
    return { queued: 0, refused: 0, text: (sent?.textContent ?? '').trim() };
  });
}

const cartCount = () => page.evaluate(() => document.querySelectorAll('aside ul li').length);

/**
 * Adds one product to the cart the way a waiter does: tap a product card, then
 * `Add` on the modifier sheet when the product has modifiers. Products whose
 * required group has no default leave Add disabled, so it walks down the grid
 * until one actually lands in the cart.
 */
async function addOne() {
  const before = await cartCount();
  for (let index = 0; index < 6; index += 1) {
    const tapped = await page.evaluate((position) => {
      const cards = [...document.querySelectorAll('div.grid-cols-2 button')].filter((button) => !button.disabled);
      const card = cards[position];
      if (!card) return false;
      card.click();
      return true;
    }, index);
    if (!tapped) break;
    await sleep(400);
    if ((await cartCount()) > before) return true;
    await page.evaluate(() => {
      const sheet = document.querySelector('div.fixed.inset-0');
      const add = [...(sheet?.querySelectorAll('button') ?? [])].find((button) =>
        /^(Add|ضيف)/.test((button.textContent ?? '').trim()),
      );
      if (add && !add.disabled) add.click();
    });
    await sleep(400);
    if ((await cartCount()) > before) return true;
    await page.evaluate(() => {
      const sheet = document.querySelector('div.fixed.inset-0');
      [...(sheet?.querySelectorAll('button') ?? [])].find((button) => (button.textContent ?? '').trim() === '✕')?.click();
    });
    await sleep(200);
  }
  return false;
}

async function send() {
  const lines = await cartCount();
  if (lines === 0) throw new Error('nothing in the cart, the send button would be disabled');
  await page.evaluate(() => {
    const button = document.querySelector('aside button[class*="bg-neutral-900"]');
    if (button && !button.disabled) button.click();
  });
  await sleep(900);
}

async function queueOne() {
  const added = await addOne();
  if (!added) throw new Error('could not put a product in the cart');
  await send();
  await sleep(300);
}

async function waitSettled(limitSeconds = 40) {
  for (let second = 0; second < limitSeconds; second += 1) {
    const entries = await dump();
    if (entries.length > 0 && entries.every((entry) => entry.status !== 'pending' && entry.status !== 'sending')) {
      return { entries, seconds: second };
    }
    await sleep(1000);
  }
  return { entries: await dump(), seconds: limitSeconds };
}

const client = new Client({ connectionString: databaseUrl() });
await client.connect();

/** One row per idempotency key, or the count that says otherwise. */
async function rowsFor(keys) {
  const result = await client.query(
    `select idempotency_key, count(*)::int as rows, min(order_number) as order_number
       from orders
      where idempotency_key = any($1::text[])
      group by 1
      order by min(order_number)`,
    [keys],
  );
  return result.rows;
}

// --- 1. Two orders with the network down.
await page.setOfflineMode(true);
await page.evaluate(() => window.dispatchEvent(new Event('offline')));
await queueOne();
await queueOne();
const offline = await dump();
check('both orders are queued in IndexedDB', offline.length === 2, JSON.stringify(offline.map((e) => e.status)));
console.log('PAYLOAD', JSON.stringify(offline.map((entry) => entry.payload)));
const badgeOffline = await badge();
check('the badge counts both queued orders', badgeOffline.queued === 2, JSON.stringify(badgeOffline));
const nothingServerSide = await rowsFor(offline.map((entry) => entry.key));
check('nothing reached the server while offline', nothingServerSide.length === 0, JSON.stringify(nothingServerSide));
await page.screenshot({ path: `${SCREENS}/ar-offline-queued.png` });

// --- 2. Back online: both land once, in the order they were queued.
await page.setOfflineMode(false);
await page.evaluate(() => window.dispatchEvent(new Event('online')));
const settled = await waitSettled();
check(
  'both queued orders are sent',
  settled.entries.length === 2 && settled.entries.every((entry) => entry.status === 'sent'),
  `after ${settled.seconds}s ${JSON.stringify(settled.entries.map((entry) => `${entry.status}:${entry.errorCode ?? ''}`))}`,
);
const badgeOnline = await badge();
check('the badge is back to all sent', badgeOnline.queued === 0, JSON.stringify(badgeOnline));
const afterOnline = await rowsFor(offline.map((entry) => entry.key));
check(
  'the database holds exactly one order per key',
  afterOnline.length === 2 && afterOnline.every((row) => row.rows === 1),
  JSON.stringify(afterOnline),
);
const numbers = afterOnline.map((row) => row.order_number);
check('they landed in the order they were taken', numbers[0] < numbers[1], `order numbers ${numbers.join(' < ')}`);
await page.screenshot({ path: `${SCREENS}/ar-offline-synced.png` });

// --- 3. Mid-flight: the server commits, the response is lost, the key is replayed.
await page.setOfflineMode(true);
await page.evaluate(() => window.dispatchEvent(new Event('offline')));
await queueOne();
const withMidflight = await dump();
const known = new Set(offline.map((entry) => entry.key));
const midFlight = withMidflight.find((entry) => !known.has(entry.key));
check('the third order is queued', Boolean(midFlight), midFlight?.key ?? 'missing');

const replay = await fetch(`${BASE}${midFlight.endpoint}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'idempotency-key': midFlight.key, cookie: `cms_session=${token}` },
  body: JSON.stringify(midFlight.payload),
});
const replayBody = await replay.json().catch(() => null);
check(
  'the replayed request creates the order once',
  replay.ok && replayBody?.data?.replayed === false,
  `status ${replay.status} replayed=${replayBody?.data?.replayed}`,
);

await page.setOfflineMode(false);
await page.evaluate(() => window.dispatchEvent(new Event('online')));
const settledMidflight = await waitSettled();
check(
  'the tablet retry settles on the same order',
  settledMidflight.entries.every((entry) => entry.status === 'sent'),
  `after ${settledMidflight.seconds}s`,
);
const afterMidflight = await rowsFor([midFlight.key]);
check(
  'the lost response did not double-charge',
  afterMidflight.length === 1 && afterMidflight[0].rows === 1,
  JSON.stringify(afterMidflight),
);
await page.screenshot({ path: `${SCREENS}/ar-offline-midflight.png` });

// --- 4. A refused order is never silent: the rate changes under the tablet.
await client.query(`update branches set service_charge_bp = service_charge_bp + 250 where id = $1`, [BRANCH]);
try {
  await addOne();
  await send();
  await sleep(1500);
  const refused = await dump();
  const last = refused.find((entry) => entry.status === 'needs_review') ?? refused[refused.length - 1];
  check(
    'a refused order is held, not marked sent',
    last?.status === 'needs_review' && last.errorCode === 'PRICE_CHANGED',
    JSON.stringify({ status: last?.status, code: last?.errorCode }),
  );
  const banner = await page.evaluate(() => {
    const paragraphs = [...document.querySelectorAll('aside p')].map((p) => (p.textContent ?? '').trim());
    return paragraphs.find((text) => /الإجمالي اتغير|The total changed/.test(text)) ?? null;
  });
  check('the waiter is told in plain words why', Boolean(banner), banner ?? 'no message on screen');
  const badgeRefused = await badge();
  check(
    'the badge stops saying all sent',
    badgeRefused.queued === 0 && /مابعتهوش|not sent/.test(badgeRefused.text),
    JSON.stringify(badgeRefused),
  );
  await page.screenshot({ path: `${SCREENS}/ar-offline-refused.png` });
} finally {
  await client.query(`update branches set service_charge_bp = service_charge_bp - 250 where id = $1`, [BRANCH]);
}

console.log('KEYS', JSON.stringify([...offline.map((entry) => entry.key), midFlight.key]));
await client.end();
await browser.close();

if (failures.length > 0) {
  console.log(`FAILED ${failures.length} check(s): ${failures.join('; ')}`);
  process.exitCode = 1;
} else {
  console.log('ALL CHECKS PASSED');
}
