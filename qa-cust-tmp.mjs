import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3000';
const login = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.zayed@demo.local', password: 'Demo#Pass1' }) });
const cookie = /cms_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')[1];
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 950 });
await page.setCookie({ name: 'cms_session', value: cookie, domain: '127.0.0.1', path: '/' });
await page.goto(`${BASE}/cashier`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 1000));
const clickStarts = async (t) => { const ok = await page.evaluate((txt) => { const el = [...document.querySelectorAll('button')].filter((b) => b.innerText.trim().startsWith(txt)).pop(); if (el) { el.click(); return true; } return false; }, t); await new Promise((r) => setTimeout(r, 900)); return ok; };
console.log('open customer panel:', await clickStarts('إضافة عميل جديد'));
await page.screenshot({ path: '/downloads/qa-cust-01.png' });
const dlg = await page.evaluate(() => ({
  tail: document.body.innerText.slice(-500).replace(/\n+/g, ' | '),
  inputs: [...document.querySelectorAll('input')].map((i) => ({ ph: i.placeholder, type: i.type })),
  buttons: [...document.querySelectorAll('button')].map((b) => b.innerText.trim()).filter(Boolean).slice(-10),
}));
console.log(JSON.stringify(dlg));
await browser.close();
