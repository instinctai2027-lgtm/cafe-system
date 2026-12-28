import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3100';
const PASSWORD = 'CafeDemo12345';
const BRANCH = '00000000-0000-4000-8000-000000000010';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 900 } });

const manager = await browser.newPage();
manager.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 140)));
await manager.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await manager.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password }) });
}, PASSWORD);
await manager.goto(`${BASE}/admin/dashboard`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2000));
console.log('banner before any call:', await manager.evaluate(() => document.body.innerText.includes('يوجد نداء')));

const cashier = await browser.newPage();
await cashier.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
const raised = await cashier.evaluate(async ([password, branchId]) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.maadi@demo.local', password }) });
  const res = await fetch('/api/manager-calls', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ branchId }) });
  const second = await fetch('/api/manager-calls', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ branchId }) });
  return { first: res.status, second: second.status, secondBody: (await second.text()).slice(0, 220) };
}, [PASSWORD, BRANCH]);
console.log('raise', JSON.stringify(raised));

await new Promise((r) => setTimeout(r, 5000));
const after = await manager.evaluate(() => ({
  banner: document.body.innerText.includes('يوجد نداء'),
  alert: [...document.querySelectorAll('[role="alert"]')].map((el) => el.innerText).join(' | ').slice(0, 200),
}));
console.log('after (no refresh):', JSON.stringify(after));
await manager.screenshot({ path: '/tmp/qa-call-banner.png' });
await browser.close();
