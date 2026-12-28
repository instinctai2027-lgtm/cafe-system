import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';
const BASE = 'http://127.0.0.1:3100';
const res = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'manager.maadi@demo.local', password: 'Demo1234!' }),
});
const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1366, height: 900 },
});
const page = await browser.newPage();
const jar = cookie.split('; ').map((c) => {
  const i = c.indexOf('=');
  return { name: c.slice(0, i), value: c.slice(i + 1), domain: '127.0.0.1', path: '/' };
});
await page.setCookie(...jar);
const logs = [];
page.on('console', (m) => logs.push(m.text()));
await page.goto(`${BASE}/admin/dashboard`, { waitUntil: 'load', timeout: 60000 }).catch((e) => console.log('goto:', e.message));
await new Promise((r) => setTimeout(r, 4000));
writeFileSync('/tmp/hyd.txt', logs.join('\n\n=====\n\n'));
console.log('captured', logs.length, 'messages');
const diff = logs.join('\n').split('\n').filter((l) => /^\s*[+-]\s/.test(l));
console.log(diff.slice(0, 20).join('\n'));
await browser.close();
