import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';
const res = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'manager.maadi@demo.local', password: (process.env.SEED_PASSWORD ?? '') }),
});
const token = /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 900, height: 700 });
await page.setCookie({ name: 'cms_lang', value: 'ar', domain: '127.0.0.1', path: '/' });
await page.setCookie({ name: 'cms_session', value: token, domain: '127.0.0.1', path: '/' });
const { execSync } = await import('node:child_process');
const PG = '/tmp/pgtest/node_modules/@embedded-postgres/linux-x64/native/bin/pg_ctl';
execSync(`${PG} -D /tmp/pgdata -m fast stop`, { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 1000));
await page.goto(`${BASE}/waiter`, { waitUntil: 'domcontentloaded', timeout: 25000 }).catch(() => undefined);
await new Promise((r) => setTimeout(r, 1500));
await page.screenshot({ path: '/downloads/screens/ar-error-boundary.png' });
const text = await page.evaluate(() => document.body.innerText.slice(0, 200));
console.log('screen text:', JSON.stringify(text));
execSync(`${PG} -D /tmp/pgdata -o "-p 55432 -k /tmp/pgrun -c listen_addresses=127.0.0.1 -c fsync=off" -l /tmp/pg.log start`, { stdio: 'ignore' });
await browser.close();
