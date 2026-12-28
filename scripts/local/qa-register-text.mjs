import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3100';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1300, height: 1000 } });
const page = await browser.newPage();
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async () => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password: 'CafeDemo12345' }) });
});
await page.goto(`${BASE}/admin/orders?branch=00000000-0000-4000-8000-000000000010&order=677334c5-eff6-4699-b91b-781560016a50`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 3000));
const detail = await page.evaluate(() => {
  const section = document.querySelector('section');
  return section ? section.innerText.replace(/\n+/g, ' | ') : 'no section';
});
console.log(detail.slice(0, 800));
await browser.close();
