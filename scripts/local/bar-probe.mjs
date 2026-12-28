import puppeteer from 'puppeteer-core';

const BASE = 'http://127.0.0.1:3100';
const BR = '00000000-0000-4000-8000-000000000010';
const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Demo1234!' }),
  });
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const jarOf = (cookie) =>
  cookie.split('; ').map((c) => {
    const i = c.indexOf('=');
    return { name: c.slice(0, i), value: c.slice(i + 1), domain: '127.0.0.1', path: '/' };
  });

const barista = await login('barista.maadi@demo.local');
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1366, height: 1000 },
});
const page = await browser.newPage();
await page.setCookie(...jarOf(barista));
await page.goto(`${BASE}/kitchen?station=BAR`, { waitUntil: 'load', timeout: 45000 }).catch(() => {});
await new Promise((r) => setTimeout(r, 7000));
const result = await page.evaluate(async (br) => {
  const res = await fetch(`/api/orders?branchId=${br}&status=SUBMITTED,IN_PREP,READY,PAID&station=BAR`, {
    credentials: 'same-origin',
  });
  const body = await res.json().catch(() => null);
  return {
    status: res.status,
    count: body?.data?.orders?.length ?? -1,
    text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 300),
  };
}, BR);
console.log(JSON.stringify(result, null, 1));
await browser.close();
