import puppeteer from 'puppeteer-core';

const BASE = 'http://127.0.0.1:3100';

async function login(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }),
  });
  const raw = res.headers.get('set-cookie') ?? '';
  return /cms_session=([^;]+)/.exec(raw)[1];
}

const manager = await login('manager.maadi@demo.local');
const waiter = await login('waiter.maadi@demo.local');

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});

const errors = [];

async function capture(locale, shots, token) {
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${locale}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${locale}: ${e}`));
  await page.setViewport({ width: 1280, height: 900 });
  await page.setCookie({ name: 'cms_lang', value: locale, domain: '127.0.0.1', path: '/' });
  if (token) await page.setCookie({ name: 'cms_session', value: token, domain: '127.0.0.1', path: '/' });
  for (const [name, path] of shots) {
    await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle2', timeout: 25000 });
    await new Promise((r) => setTimeout(r, 700));
    const dir = await page.evaluate(() => document.documentElement.dir);
    await page.screenshot({ path: `/downloads/screens/${locale}-${name}.png` });
    console.log(locale, name, 'dir=' + dir);
  }
  await page.close();
}

await capture('ar', [['kitchen', '/kitchen'], ['cashier', '/cashier'], ['admin', '/admin'], ['reports', '/reports'], ['qr', '/order/seed-qr-maadi-table-01-4f8a2c']], manager);
await capture('ar', [['waiter', '/waiter']], waiter);
await capture('ar', [['people', '/admin/people']], manager);
await capture('en', [['waiter', '/waiter']], waiter);
await capture('en', [['kitchen', '/kitchen'], ['cashier', '/cashier'], ['reports', '/reports']], manager);
await capture('ar', [['login', '/login']], null);

const tablet = await browser.newPage();
await tablet.setViewport({ width: 834, height: 1112, isMobile: true, hasTouch: true });
await tablet.setCookie({ name: 'cms_lang', value: 'ar', domain: '127.0.0.1', path: '/' });
await tablet.setCookie({ name: 'cms_session', value: waiter, domain: '127.0.0.1', path: '/' });
await tablet.goto(`${BASE}/waiter`, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 700));
await tablet.screenshot({ path: '/downloads/screens/ar-waiter-tablet.png' });
console.log('ar waiter-tablet');

console.log('console errors:', JSON.stringify(errors.slice(0, 8)));
await browser.close();
