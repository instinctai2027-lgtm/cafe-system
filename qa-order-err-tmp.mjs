import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3000';
const login = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.zayed@demo.local', password: 'Demo#Pass1' }) });
const cookie = /cms_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')[1];
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 950 });
await page.setCookie({ name: 'cms_session', value: cookie, domain: '127.0.0.1', path: '/' });
const api = [];
page.on('response', async (res) => {
  const url = res.url();
  if (url.includes('/api/') && res.request().method() !== 'GET') {
    let body = '';
    try { body = (await res.text()).slice(0, 400); } catch {}
    api.push({ method: res.request().method(), url: url.replace(BASE, ''), status: res.status(), body, req: (res.request().postData() ?? '').slice(0, 300) });
  }
});
await page.goto(`${BASE}/cashier`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 1000));
const clickStarts = async (t) => { const ok = await page.evaluate((txt) => { const el = [...document.querySelectorAll('button')].filter((b) => b.innerText.trim().startsWith(txt)).pop(); if (el) { el.click(); return true; } return false; }, t); await new Promise((r) => setTimeout(r, 900)); return ok; };
await clickStarts('إسبريسو'); await clickStarts('إضافة ·'); await clickStarts('كاش'); await clickStarts('إرسال الطلب');
await new Promise((r) => setTimeout(r, 1500));
console.log(JSON.stringify(api, null, 1).slice(0, 2000));
await browser.close();
