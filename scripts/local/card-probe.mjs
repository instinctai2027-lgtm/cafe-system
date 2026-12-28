import puppeteer from 'puppeteer-core';

const BASE = 'http://127.0.0.1:3100';
const r = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'barista.maadi@demo.local', password: 'Demo1234!' }),
});
const c = (r.headers.getSetCookie?.() ?? []).map((x) => x.split(';')[0]).join('; ');
const jar = c.split('; ').map((x) => {
  const i = x.indexOf('=');
  return { name: x.slice(0, i), value: x.slice(i + 1), domain: '127.0.0.1', path: '/' };
});
const b = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1200, height: 800 },
});
const p = await b.newPage();
await p.setCookie(...jar);
await p.goto(`${BASE}/kitchen?station=KITCHEN`, { waitUntil: 'load', timeout: 45000 }).catch(() => {});
await new Promise((res) => setTimeout(res, 4000));
const html = await p.evaluate(() => {
  const card = document.querySelector('ul li li') ?? document.querySelector('li');
  return card ? card.outerHTML.slice(0, 1200) : 'no card';
});
console.log(html);
await b.close();
