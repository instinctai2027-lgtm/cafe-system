import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3000';
const login = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.zayed@demo.local', password: 'Demo#Pass1' }) });
const cookie = /cms_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')[1];
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 950 });
await page.setCookie({ name: 'cms_session', value: cookie, domain: '127.0.0.1', path: '/' });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e).slice(0, 160)));
await page.goto(`${BASE}/cashier`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 1000));
const clickText = async (t) => {
  const ok = await page.evaluate((txt) => {
    const el = [...document.querySelectorAll('button')].find((b) => b.innerText.trim().startsWith(txt));
    if (el) { el.click(); return true; }
    return false;
  }, t);
  await new Promise((r) => setTimeout(r, 800));
  return ok;
};
console.log('add espresso 1:', await clickText('إسبريسو'));
console.log('add espresso 2:', await clickText('إسبريسو'));
await page.screenshot({ path: '/downloads/qa-sale-01-cart.png' });
console.log('select cash:', await clickText('كاش'));
await page.screenshot({ path: '/downloads/qa-sale-02-cash.png' });
const after = await page.evaluate(() => ({
  text: document.body.innerText.slice(0, 1200),
  buttons: [...document.querySelectorAll('button')].map((b) => b.innerText.trim()).filter(Boolean).slice(0, 30),
  inputs: [...document.querySelectorAll('input')].map((i) => ({ ph: i.placeholder, v: i.value, type: i.type })),
}));
console.log(JSON.stringify({ buttons: after.buttons, inputs: after.inputs }, null, 1).slice(0, 1200));
console.log('page errors:', errors.slice(0, 3));
await browser.close();
