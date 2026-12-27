import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3102';
const login = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'manager.zayed@demo.local', password: 'Demo#Pass1' }),
});
const cookie = /cms_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')?.[1];
if (!cookie) { console.log('login failed', login.status, await login.text()); process.exit(1); }
const H = { 'content-type': 'application/json', cookie: `cms_session=${cookie}` };
const branchId = '00000000-0000-4000-8000-000000000011';

const items = await (await fetch(`${BASE}/api/inventory?branchId=${branchId}`, { headers: H })).json();
const list = items?.data?.items ?? [];
console.log('inventory items:', list.length);

// one expense, one drawing, one wastage - so the screens have something real in them
const today = new Date().toISOString();
const post = async (path, body, method = 'POST') => {
  const res = await fetch(`${BASE}${path}`, { method, headers: H, body: JSON.stringify(body) });
  return { status: res.status, body: await res.text() };
};
console.log('expense', (await post('/api/expenses', { branchId, category: 'PURCHASES', description: 'توريد بن 5 كيلو', amountMinor: 185000, spentAt: today, paidVia: 'كاش' })).status);
console.log('draw', (await post('/api/expenses', { branchId, category: 'OTHER', description: 'سحب المالك', amountMinor: 300000, spentAt: today, isOwnerDraw: true })).status);
if (list[0]) {
  const waste = await post(`/api/inventory/${list[0].id}/adjust`, { branchId, deltaMilli: -250, note: 'لبن فسد', reason: 'WASTAGE', wasteKind: 'WASTAGE' });
  console.log('waste', waste.status, waste.body.slice(0, 120));
}
const started = await post('/api/stocktakes', { branchId, note: 'جرد أول الشهر' });
console.log('stocktake', started.status, started.body.slice(0, 100));
const stocktakeId = JSON.parse(started.body)?.data?.id;
if (stocktakeId && list[0]) {
  const saved = await post(`/api/stocktakes/${stocktakeId}`, {
    branchId,
    action: 'save',
    counts: list.slice(0, 3).map((item, index) => ({ inventoryItemId: item.id, countedMilli: Math.max(0, item.quantityMilli - (index === 0 ? 500 : 0)) })),
  }, 'PATCH');
  console.log('counts', saved.status, saved.body.slice(0, 120));
}

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 950 });
await page.setCookie({ name: 'cms_session', value: cookie, domain: '127.0.0.1', path: '/' });
for (const [path, out] of [
  ['/admin/expenses', '/downloads/admin-expenses.png'],
  ['/admin/alerts', '/downloads/admin-alerts.png'],
  ['/admin/stocktake', '/downloads/admin-stocktake.png'],
  ['/admin/recipes', '/downloads/admin-recipes.png'],
  ['/admin/waste', '/downloads/admin-waste.png'],
]) {
  const response = await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle0' });
  await new Promise((r) => setTimeout(r, 500));
  await page.screenshot({ path: out });
  const title = await page.title();
  console.log(path, response.status(), out, '|', title);
}
await browser.close();
