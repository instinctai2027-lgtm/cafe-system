import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const errors = [];
for (const [locale, path, name] of [
  ['ar', '/order/seed-qr-maadi-table-01-4f8a2c', 'qr'],
  ['ar', '/kiosk/seed-kiosk-maadi-shared-7a3f92c1', 'kiosk'],
  ['en', '/order/seed-qr-maadi-table-01-4f8a2c', 'qr'],
]) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`${name}:${locale}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}:${locale}: ${m.text()}`); });
  await page.setViewport({ width: 900, height: 1100 });
  await page.setCookie({ name: 'cms_lang', value: locale, domain: '127.0.0.1', path: '/' });
  await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle2', timeout: 25000 });
  await new Promise((r) => setTimeout(r, 800));
  await page.screenshot({ path: `/downloads/screens/${locale}-${name}-menu.png` });
  console.log('shot', locale, name, await page.evaluate(() => document.documentElement.dir));
  await page.close();
}
console.log('errors:', JSON.stringify(errors.slice(0, 4)));
await browser.close();
