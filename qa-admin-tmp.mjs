import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3000';
const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.zayed@demo.local', password: 'Demo#Pass1' }) });
const cookie = /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')[1];
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 950 });
await page.setCookie({ name: 'cms_session', value: cookie, domain: '127.0.0.1', path: '/' });
const pages = ['/admin/menu', '/admin/people', '/admin/screens', '/admin/public-link', '/admin/messaging', '/admin/audit', '/admin/shifts'];
for (const p of pages) {
  const res = await page.goto(`${BASE}${p}`, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => null);
  await new Promise((x) => setTimeout(x, 1200));
  const info = await page.evaluate(() => {
    const text = document.body.innerText;
    // raw i18n keys leaking into the UI look like dotted lowercase identifiers
    const keys = [...new Set((text.match(/\b[a-z][a-zA-Z]+(?:\.[a-zA-Z]+){1,3}\b/g) ?? []).filter((k) => !/\.(com|local|png|js|css|eg|net)/.test(k)))].slice(0, 8);
    return { len: text.length, keys, head: text.replace(/\n+/g, ' | ').slice(0, 220) };
  });
  await page.screenshot({ path: `/downloads/qa-admin-${p.split('/').pop()}.png` });
  console.log(`${p} ${res?.status()} len=${info.len} keys=${JSON.stringify(info.keys)}`);
  console.log('   ', info.head);
}
await browser.close();
