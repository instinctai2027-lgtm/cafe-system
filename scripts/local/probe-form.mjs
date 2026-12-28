import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1200 } });
const page = await browser.newPage();
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password }) });
}, process.env.SEED_PASSWORD ?? 'CafeDemo12345');
await page.goto(`${BASE}/admin/menu`, { waitUntil: 'domcontentloaded' });
await sleep(2500);
const form = await page.evaluate(() => {
  const f = [...document.querySelectorAll('form')].find((x) => /إضافة صنف/.test(x.textContent || ''));
  if (!f) return 'none';
  return [...f.querySelectorAll('label')].map((label) => ({
    text: (label.querySelector('span')?.textContent || '').trim(),
    input: label.querySelector('input')?.outerHTML.slice(0, 120) ?? label.querySelector('select')?.outerHTML.slice(0, 80) ?? '',
  }));
});
console.log(JSON.stringify(form, null, 1).slice(0, 1500));
await browser.close();
