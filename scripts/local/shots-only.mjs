import puppeteer from 'puppeteer-core';

const BASE = 'http://127.0.0.1:3100';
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
const waiter = await login('waiter.maadi@demo.local');

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1366, height: 1000 },
});
const page = await browser.newPage();
await page.setCookie(...jarOf(barista));
await page.goto(`${BASE}/kitchen?station=BAR`, { waitUntil: 'load', timeout: 45000 });
await new Promise((r) => setTimeout(r, 6000));
await new Promise((r) => setTimeout(r, 5000));
await page.screenshot({ path: '/downloads/bar-board.png' });
console.log((await page.evaluate(() => document.body.innerText)).slice(0, 500));

await page.setCookie(...jarOf(waiter));
await page.goto(`${BASE}/waiter`, { waitUntil: 'load', timeout: 45000 });
await new Promise((r) => setTimeout(r, 5000));
await page.screenshot({ path: '/downloads/waiter-ready.png' });
await browser.close();
console.log('done');
