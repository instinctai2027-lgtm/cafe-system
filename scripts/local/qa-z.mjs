import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'CafeDemo12345';
const BRANCH = '00000000-0000-4000-8000-000000000010';

async function session(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') ?? '']).map((c) => c.split(';')[0]).filter(Boolean).join('; ');
  return { cookie };
}
async function call(cookie, path, init = {}) {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) } });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 200); }
  return { status: res.status, body };
}

const cashier = await session('cashier.maadi@demo.local');
const existing = (await call(cashier.cookie, `/api/shifts?branchId=${BRANCH}`)).body?.data?.shift;
if (existing) {
  const closed = await call(cashier.cookie, `/api/shifts/${existing.id}/close`, { method: 'POST', body: JSON.stringify({ countedCashMinor: 0, varianceReason: 'QA cleanup' }) });
  console.log('closed a leftover shift:', closed.status);
}
const opened = await call(cashier.cookie, '/api/shifts', { method: 'POST', body: JSON.stringify({ branchId: BRANCH, openingFloatMinor: 10000 }) });
console.log('opened shift with 100.00 float:', opened.status);

const phone = `0109955${String(Date.now()).slice(-4)}`;
const customer = await call(cashier.cookie, '/api/customers', { method: 'POST', body: JSON.stringify({ name: 'QA Z', phone }) });
const menu = await call(cashier.cookie, `/api/menu?branchId=${BRANCH}`);
const espresso = menu.body?.data?.categories?.flatMap((c) => c.products).find((p) => p.name === 'Espresso');
const key = `qa-z-${Date.now()}`;
const order = await call(cashier.cookie, '/api/orders', {
  method: 'POST', headers: { 'idempotency-key': key },
  body: JSON.stringify({ branchId: BRANCH, source: 'POS', serviceType: 'TAKEAWAY', status: 'SUBMITTED', customerId: customer.body?.data?.customer?.id, items: [{ productId: espresso.id, quantity: 1, modifierIds: [] }] }),
});
const orderId = order.body?.data?.order?.id;
const total = order.body?.data?.order?.totalMinor;
await call(cashier.cookie, `/api/orders/${orderId}/payments`, { method: 'POST', headers: { 'idempotency-key': `${key}-pay` }, body: JSON.stringify({ amountMinor: total, method: 'CASH' }) });
console.log('one cash sale:', total);

const shift = (await call(cashier.cookie, `/api/shifts?branchId=${BRANCH}`)).body?.data?.shift;
const closed = await call(cashier.cookie, `/api/shifts/${shift.id}/close`, { method: 'POST', body: JSON.stringify({ countedCashMinor: 10000 + total }) });
const z = closed.body?.data?.zReport;
console.log('close:', closed.status);
console.log('Z report:', JSON.stringify(z, null, 1).slice(0, 900));

// The receipt the printer would get: barcode and QR must be real images with size.
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 420, height: 900 } });
const page = await browser.newPage();
await page.setCookie({ name: 'cms_session', value: cashier.cookie.split('cms_session=')[1] ?? '', domain: 'localhost', path: '/' });
await page.goto(`${BASE}/print/receipt/${orderId}`, { waitUntil: 'networkidle2' });
const receipt = await page.evaluate(() => {
  const images = [...document.querySelectorAll('img, svg')].map((el) => ({
    tag: el.tagName.toLowerCase(),
    width: Math.round(el.getBoundingClientRect().width),
    height: Math.round(el.getBoundingClientRect().height),
    alt: el.getAttribute('alt') ?? '',
  }));
  const text = document.body.innerText;
  return { images, hasNumber: /#?\d{1,6}/.test(text), text: text.replace(/\s+/g, ' ').slice(0, 200) };
});
console.log('receipt images:', JSON.stringify(receipt.images));
await page.screenshot({ path: '/tmp/qa-receipt-page.png', fullPage: true });
await browser.close();
