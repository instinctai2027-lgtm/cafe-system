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

const clickText = async (text) => {
  const ok = await page.evaluate((t) => {
    const el = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === t || b.innerText.trim().startsWith(t));
    if (el) { el.click(); return true; }
    return false;
  }, text);
  await new Promise((r) => setTimeout(r, 900));
  return ok;
};
console.log('clicked open shift:', await clickText('فتح وردية'));
await page.screenshot({ path: '/downloads/qa-shift-01-dialog.png' });
const dialog = await page.evaluate(() => ({
  text: document.body.innerText.slice(0, 700),
  inputs: [...document.querySelectorAll('input')].map((i) => ({ name: i.name, type: i.type, placeholder: i.placeholder, value: i.value })),
  buttons: [...document.querySelectorAll('button')].map((b) => b.innerText.trim()).filter(Boolean).slice(0, 20),
}));
console.log(JSON.stringify(dialog, null, 1).slice(0, 1400));
await browser.close();
