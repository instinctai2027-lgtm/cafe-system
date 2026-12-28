import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'CafeDemo12345';
const checks = [
  { email: 'cashier.maadi@demo.local', path: '/admin/people' },
  { email: 'cashier.maadi@demo.local', path: '/admin/database' },
  { email: 'cashier.maadi@demo.local', path: '/admin/audit' },
  { email: 'cashier.maadi@demo.local', path: '/reports' },
  { email: 'waiter.maadi@demo.local', path: '/admin/menu' },
  { email: 'waiter.maadi@demo.local', path: '/cashier' },
  { email: 'barista.maadi@demo.local', path: '/admin/shifts' },
  { email: 'manager.maadi@demo.local', path: '/admin/database' },
];

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1280, height: 900 } });
for (const check of checks) {
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
  await page.evaluate(async (email, password) => {
    await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) });
  }, check.email, PASSWORD);
  const res = await page.goto(`${BASE}${check.path}`, { waitUntil: 'networkidle2' });
  const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 220));
  console.log(`${check.email} ${check.path} -> ${res.status()} ${page.url().replace(BASE, '')} | ${text}`);
  await page.close();
}
await browser.close();
