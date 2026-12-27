import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';
async function login(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }),
  });
  return /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];
}
const waiter = await login('waiter.maadi@demo.local');
const last = await fetch(`${BASE}/api/orders/last?branchId=00000000-0000-4000-8000-000000000010`, {
  headers: { cookie: `cms_session=${waiter}` },
});
const body = await last.json();
console.log('last:', last.status, JSON.stringify(body).slice(0, 220));

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const errors = [];
for (const locale of ['ar', 'en']) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`${locale}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${locale}: ${m.text()}`); });
  await page.setViewport({ width: 1280, height: 1000 });
  await page.setCookie({ name: 'cms_lang', value: locale, domain: '127.0.0.1', path: '/' });
  await page.setCookie({ name: 'cms_session', value: waiter, domain: '127.0.0.1', path: '/' });
  await page.goto(`${BASE}/waiter`, { waitUntil: 'networkidle2', timeout: 25000 });
  await new Promise((r) => setTimeout(r, 700));
  const clicked = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button')];
    const target = buttons.find((b) => /كرر|Repeat/i.test(b.textContent ?? ''));
    if (target) { target.click(); return true; }
    return false;
  });
  await new Promise((r) => setTimeout(r, 900));
  await page.screenshot({ path: `/downloads/screens/${locale}-waiter-repeat.png` });
  console.log('shot', locale, 'clicked=' + clicked, await page.evaluate(() => document.documentElement.dir));
  await page.close();
}
console.log('errors:', JSON.stringify(errors.slice(0, 5)));
await browser.close();
