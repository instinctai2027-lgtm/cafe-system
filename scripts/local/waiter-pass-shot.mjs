import puppeteer from 'puppeteer-core';

const BASE = 'http://127.0.0.1:3100';
const BR = '00000000-0000-4000-8000-000000000010';
const ESPRESSO = '00000000-0000-4000-8000-000000000200';
const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Demo1234!' }),
  });
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const call = async (cookie, path, init = {}) => {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
  const t = await res.text();
  try { return { status: res.status, body: JSON.parse(t) }; } catch { return { status: res.status, body: t.slice(0, 200) }; }
};

const cashier = await login('cashier.maadi@demo.local');
const barista = await login('barista.maadi@demo.local');
const waiter = await login('waiter.maadi@demo.local');

for (let i = 0; i < 2; i++) {
  const made = await call(cashier, '/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': `pass-${Date.now()}-${i}` },
    body: JSON.stringify({
      branchId: BR,
      serviceType: 'DINE_IN',
      status: 'SUBMITTED',
      items: [{ productId: ESPRESSO, quantity: 2 }],
    }),
  });
  const order = made.body?.data?.order;
  if (!order) { console.log('create failed', made.status); continue; }
  await call(cashier, `/api/orders/${order.id}/payments`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `passpay-${Date.now()}-${i}` },
    body: JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor }),
  });
  await call(barista, `/api/orders/${order.id}/station`, { method: 'POST', body: JSON.stringify({ station: 'BAR', status: 'IN_PREP' }) });
  const done = await call(barista, `/api/orders/${order.id}/station`, { method: 'POST', body: JSON.stringify({ station: 'BAR', status: 'READY' }) });
  console.log('order', order.orderNumber, 'ready ->', done.status);
}

const jar = waiter.split('; ').map((x) => {
  const i = x.indexOf('=');
  return { name: x.slice(0, i), value: x.slice(i + 1), domain: '127.0.0.1', path: '/' };
});
const b = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1366, height: 1000 },
});
const p = await b.newPage();
await p.setCookie(...jar);
await p.goto(`${BASE}/waiter`, { waitUntil: 'load', timeout: 45000 }).catch(() => {});
await new Promise((r) => setTimeout(r, 4000));
await p.screenshot({ path: '/downloads/waiter-ready.png' });
console.log((await p.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ').slice(0, 220));
await b.close();
