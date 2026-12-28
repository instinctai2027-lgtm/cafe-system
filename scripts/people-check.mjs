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
const headers = { 'content-type': 'application/json', cookie: `cms_session=${manager}` };

const created = await fetch(`${BASE}/api/admin/people`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    email: 'smoke.barista@demo.local',
    fullName: 'Smoke Barista',
    password: (process.env.SEED_PASSWORD ?? ''),
    roleCode: 'BARISTA',
    branchId: '00000000-0000-4000-8000-000000000010',
  }),
});
const createdBody = await created.json();
console.log('create:', created.status, JSON.stringify(createdBody).slice(0, 160));

const dup = await fetch(`${BASE}/api/admin/people`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    email: 'smoke.barista@demo.local',
    fullName: 'Smoke Barista',
    password: (process.env.SEED_PASSWORD ?? ''),
    roleCode: 'BARISTA',
    branchId: '00000000-0000-4000-8000-000000000010',
  }),
});
console.log('duplicate:', dup.status, (await dup.text()).slice(0, 120));

const userId = createdBody?.data?.userId;
if (userId) {
  const patched = await fetch(`${BASE}/api/admin/people/${userId}`, {
    method: 'PATCH',
    headers,
    body: JSON.stringify({ roleCode: 'CASHIER', branchId: '00000000-0000-4000-8000-000000000010' }),
  });
  console.log('role change:', patched.status);
}

const list = await fetch(`${BASE}/api/admin/people`, { headers });
const listBody = await list.json();
const person = listBody?.data?.people?.find((row) => row.id === userId);
console.log('listed:', JSON.stringify({ email: person?.email, roles: person?.roles?.map((r) => r.code), branches: person?.branches }));

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
});
const errors = [];
for (const locale of ['ar', 'en']) {
  const page = await browser.newPage();
  page.on('pageerror', (e) => errors.push(`${locale}: ${e}`));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${locale}: ${m.text()}`); });
  await page.setViewport({ width: 1280, height: 1000 });
  await page.setCookie({ name: 'cms_lang', value: locale, domain: '127.0.0.1', path: '/' });
  await page.setCookie({ name: 'cms_session', value: manager, domain: '127.0.0.1', path: '/' });
  await page.goto(`${BASE}/admin/people`, { waitUntil: 'networkidle2', timeout: 25000 });
  await new Promise((r) => setTimeout(r, 700));
  const dir = await page.evaluate(() => document.documentElement.dir);
  await page.screenshot({ path: `/downloads/screens/${locale}-people-admin.png` });
  console.log('shot', locale, 'dir=' + dir);
  await page.close();
}
console.log('console errors:', JSON.stringify(errors.slice(0, 6)));
await browser.close();
