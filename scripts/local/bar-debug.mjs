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
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1366, height: 1000 },
});
const page = await browser.newPage();
await page.setCookie(...jarOf(barista));
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text().slice(0, 300)}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message.slice(0, 300)}`));
page.on('response', async (res) => {
  const url = res.url();
  if (url.includes('/api/')) {
    let body = '';
    try { body = (await res.text()).slice(0, 200); } catch { /* ignore */ }
    logs.push(`[net] ${res.status()} ${url.slice(url.indexOf('/api'))} -> ${body}`);
  }
});
await page.goto(`${BASE}${process.env.PATHX ?? '/kitchen?station=BAR'}`, { waitUntil: 'load', timeout: 45000 }).catch((e) => logs.push('goto: ' + e.message));
await new Promise((r) => setTimeout(r, 8000));
console.log(logs.join('\n'));
await browser.close();
