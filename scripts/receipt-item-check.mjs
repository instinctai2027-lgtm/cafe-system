import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';
const BRANCH = '00000000-0000-4000-8000-000000000010';
async function login(email) {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }) });
  return /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];
}
const waiter = await login('waiter.maadi@demo.local');
const cashier = await login('cashier.maadi@demo.local');

const created = await fetch(`${BASE}/api/orders`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), cookie: `cms_session=${waiter}` },
  body: JSON.stringify({
    branchId: BRANCH,
    source: 'WAITER',
    serviceType: 'TAKEAWAY',
    status: 'SUBMITTED',
    items: [
      { productId: '00000000-0000-4000-8000-000000000202', quantity: 2, modifierIds: [] },
      { productId: '00000000-0000-4000-8000-000000000201', quantity: 1, modifierIds: ['00000000-0000-4000-8000-000000000440'] },
    ],
  }),
});
const body = await created.json();
console.log('order:', created.status, body?.data?.order?.orderNumber, 'subtotal', body?.data?.order?.subtotalMinor);
const order = body.data.order;
const tea = order.items[0];

const applied = await fetch(`${BASE}/api/orders/${order.id}/items/${tea.id}/discount`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: `cms_session=${cashier}` },
  body: JSON.stringify({ kind: 'AMOUNT', value: 1000, reason: 'الشاي على حسابنا' }),
});
const appliedBody = await applied.json();
console.log('item discount:', applied.status, 'subtotal', appliedBody?.data?.order?.subtotalMinor, 'tea line', appliedBody?.data?.order?.items?.[0]?.lineTotalMinor);

const noPin = await fetch(`${BASE}/api/orders/${order.id}/items/${tea.id}/discount`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: `cms_session=${cashier}` },
  body: JSON.stringify({ kind: 'PERCENT', value: 5000, reason: 'half price' }),
});
console.log('50% without pin:', noPin.status, (await noPin.text()).slice(0, 110));

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
for (const locale of ['ar', 'en']) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 1000 });
  await page.setCookie({ name: 'cms_lang', value: locale, domain: '127.0.0.1', path: '/' });
  await page.setCookie({ name: 'cms_session', value: cashier, domain: '127.0.0.1', path: '/' });
  await page.goto(`${BASE}/cashier`, { waitUntil: 'networkidle2', timeout: 25000 });
  await new Promise((r) => setTimeout(r, 1200));
  await page.evaluate((number) => {
    const buttons = [...document.querySelectorAll('button')];
    buttons.find((b) => (b.textContent ?? '').includes(`#${number}`))?.click();
  }, order.orderNumber);
  await new Promise((r) => setTimeout(r, 600));
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => (x.textContent ?? '').includes('معاينة') || (x.textContent ?? '').includes('Preview'));
    b?.click();
  });
  await new Promise((r) => setTimeout(r, 700));
  await page.screenshot({ path: `/downloads/screens/${locale}-receipt-item-discount.png` });
  console.log('shot', locale);
  await page.close();
}
await browser.close();
