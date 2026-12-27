import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';
const res = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'manager.maadi@demo.local', password: (process.env.SEED_PASSWORD ?? '') }),
});
const token = /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];
const headers = { 'content-type': 'application/json', cookie: `cms_session=${token}` };

const created = await fetch(`${BASE}/api/branches`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ name: 'Smoke Branch', code: 'SMOKE-1', taxRateBp: 1400 }),
});
const createdBody = await created.json();
console.log('create:', created.status, JSON.stringify(createdBody).slice(0, 120));

const dup = await fetch(`${BASE}/api/branches`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ name: 'Smoke Again', code: 'smoke-1' }),
});
console.log('duplicate:', dup.status, (await dup.text()).slice(0, 100));

const branchId = createdBody?.data?.branchId;
if (branchId) {
  const patch = await fetch(`${BASE}/api/branches/${branchId}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ serviceChargeBp: 1200, phone: '+20 2 5555 0101' }),
  });
  console.log('patch:', patch.status, (await patch.text()).slice(0, 120));
  const list = await fetch(`${BASE}/api/branches`, { headers });
  const body = await list.json();
  const row = body?.data?.branches?.find((b) => b.id === branchId);
  console.log('listed:', JSON.stringify(row));
}

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const errors = [];
for (const locale of ['ar', 'en']) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`${locale}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${locale}: ${m.text()}`); });
  await page.setViewport({ width: 1280, height: 1000 });
  await page.setCookie({ name: 'cms_lang', value: locale, domain: '127.0.0.1', path: '/' });
  await page.setCookie({ name: 'cms_session', value: token, domain: '127.0.0.1', path: '/' });
  await page.goto(`${BASE}/admin/branches`, { waitUntil: 'networkidle2', timeout: 25000 });
  await new Promise((r) => setTimeout(r, 700));
  await page.screenshot({ path: `/downloads/screens/${locale}-branches-admin.png` });
  console.log('shot', locale, await page.evaluate(() => document.documentElement.dir));
  await page.close();
}
console.log('errors:', JSON.stringify(errors.slice(0, 5)));
await browser.close();
