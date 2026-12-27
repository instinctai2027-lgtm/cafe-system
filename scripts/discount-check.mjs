import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';

async function login(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }),
  });
  return /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];
}

const waiter = await login('waiter.maadi@demo.local');
const cashier = await login('cashier.maadi@demo.local');

// Use whatever unpaid order the cashier already has, so the script never
// depends on hard-coded product or modifier ids.
const list = await fetch(`${BASE}/api/orders?branchId=00000000-0000-4000-8000-000000000010&status=SUBMITTED,IN_PREP,READY,SERVED`, {
  headers: { cookie: `cms_session=${cashier}` },
});
const listBody = await list.json();
const open = listBody?.data?.orders ?? [];
const target = open.find((order) => order.paidMinor === 0) ?? open[0];
if (!target) {
  console.log('no open order to discount');
  process.exit(0);
}
console.log('order:', target.orderNumber, 'subtotal', target.subtotalMinor);
const orderId = target.id;

const headers = { 'content-type': 'application/json', cookie: `cms_session=${cashier}` };
const small = await fetch(`${BASE}/api/orders/${orderId}/discount`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ kind: 'PERCENT', value: 500, reason: 'Regular customer' }),
});
console.log('5%:', small.status, (await small.text()).slice(0, 160));

const big = await fetch(`${BASE}/api/orders/${orderId}/discount`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ kind: 'PERCENT', value: 2000, reason: 'Staff meal' }),
});
console.log('20% without pin:', big.status, (await big.text()).slice(0, 140));

const withPin = await fetch(`${BASE}/api/orders/${orderId}/discount`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ kind: 'PERCENT', value: 2000, reason: 'Staff meal', managerPin: (process.env.SEED_MANAGER_PIN ?? '') }),
});
console.log('20% with pin:', withPin.status, (await withPin.text()).slice(0, 200));

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const errors = [];
for (const locale of ['ar', 'en']) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`${locale}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${locale}: ${m.text()}`); });
  await page.setViewport({ width: 1280, height: 1000 });
  await page.setCookie({ name: 'cms_lang', value: locale, domain: '127.0.0.1', path: '/' });
  await page.setCookie({ name: 'cms_session', value: cashier, domain: '127.0.0.1', path: '/' });
  await page.goto(`${BASE}/cashier`, { waitUntil: 'networkidle2', timeout: 25000 });
  await new Promise((r) => setTimeout(r, 900));
  await page.screenshot({ path: `/downloads/screens/${locale}-cashier-discount.png` });
  console.log('shot', locale, 'cashier', await page.evaluate(() => document.documentElement.dir));
  await page.evaluate((number) => {
    const buttons = [...document.querySelectorAll('button')];
    const row = buttons.find((b) => (b.textContent ?? '').includes(`#${number}`));
    if (row) row.click();
  }, target.orderNumber);
  await new Promise((r) => setTimeout(r, 700));
  await page.screenshot({ path: `/downloads/screens/${locale}-cashier-discount.png` });
  const clicked = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button')];
    const target = buttons.find((b) => /فاتورة|Receipt|preview/i.test(b.textContent ?? ''));
    if (target) { target.click(); return true; }
    return false;
  });
  if (clicked) {
    await new Promise((r) => setTimeout(r, 800));
    await page.screenshot({ path: `/downloads/screens/${locale}-receipt-discount.png` });
    console.log('shot', locale, 'receipt');
  } else {
    console.log('receipt button not found', locale);
  }
  await page.close();
}
console.log('errors:', JSON.stringify(errors.slice(0, 5)));
await browser.close();
