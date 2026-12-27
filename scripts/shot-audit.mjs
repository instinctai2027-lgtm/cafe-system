import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';
const res = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'manager.maadi@demo.local', password: (process.env.SEED_PASSWORD ?? '') }),
});
const token = /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const errors = [];
for (const locale of ['ar', 'en']) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`${locale}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${locale}: ${m.text()}`); });
  await page.setViewport({ width: 1280, height: 1000 });
  await page.setCookie({ name: 'cms_lang', value: locale, domain: '127.0.0.1', path: '/' });
  await page.setCookie({ name: 'cms_session', value: token, domain: '127.0.0.1', path: '/' });
  await page.goto(`${BASE}/admin/audit`, { waitUntil: 'networkidle2', timeout: 25000 });
  await new Promise((r) => setTimeout(r, 700));
  const clicked = await page.evaluate(() => {
    const buttons = [...document.querySelectorAll('button')];
    const target = buttons.find((b) => /تحقق|Verify/i.test(b.textContent ?? ''));
    if (target) { target.click(); return true; }
    return false;
  });
  await new Promise((r) => setTimeout(r, 1200));
  await page.screenshot({ path: `/downloads/screens/${locale}-audit-chain.png` });
  console.log('shot', locale, 'clicked=' + clicked, await page.evaluate(() => document.documentElement.dir));
  await page.close();
}
console.log('errors:', JSON.stringify(errors.slice(0, 4)));
await browser.close();
