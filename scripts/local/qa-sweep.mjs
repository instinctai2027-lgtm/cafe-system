import puppeteer from 'puppeteer-core';

const BASE = 'http://localhost:3000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'CafeDemo12345';
const roles = [
  { email: 'admin@platform.local', pages: ['/', '/cashier', '/kitchen', '/waiter', '/reports', '/admin/menu', '/admin/menu/modifiers', '/admin/people', '/admin/branches', '/admin/shifts', '/admin/expenses', '/admin/inventory', '/admin/recipes', '/admin/stocktake', '/admin/waste', '/admin/discount-codes', '/admin/messaging', '/admin/public-link', '/admin/screens', '/admin/orders', '/admin/audit', '/admin/alerts', '/admin/database', '/admin/dashboard', '/account/password'] },
  { email: 'manager.maadi@demo.local', pages: ['/', '/cashier', '/kitchen', '/admin/menu', '/admin/shifts', '/admin/expenses', '/reports', '/admin/people'] },
  { email: 'cashier.maadi@demo.local', pages: ['/', '/cashier', '/admin/menu', '/reports', '/admin/people', '/admin/shifts'] },
  { email: 'waiter.maadi@demo.local', pages: ['/', '/waiter', '/kitchen', '/reports', '/cashier'] },
  { email: 'barista.maadi@demo.local', pages: ['/', '/kitchen', '/cashier', '/reports'] },
];

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1280, height: 900 },
});

const problems = [];
for (const role of roles) {
  const page = await browser.newPage();
  const errors = [];
  page.on('response', (r) => { if (r.status() >= 500) errors.push(`${r.status()} ${r.url().replace(BASE, '').slice(0, 80)}`); });
  page.on('pageerror', (e) => errors.push(`pageerror ${e.message.slice(0, 100)}`));

  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
  const login = await page.evaluate(async (email, password) => {
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    return { status: res.status, body: (await res.text()).slice(0, 160) };
  }, role.email, PASSWORD);

  for (const path of role.pages) {
    const before = errors.length;
    const res = await page.goto(`${BASE}${path}`, { waitUntil: 'networkidle2' }).catch(() => null);
    await new Promise((r) => setTimeout(r, 600));
    const status = res ? res.status() : 0;
    const finalUrl = page.url().replace(BASE, '');
    const text = await page.evaluate(() => document.body.innerText.slice(0, 500)).catch(() => '');
    const redPage = /Application error|Unhandled Runtime Error|Something went wrong|Internal Server Error/i.test(text);
    const kickedToLogin = finalUrl.startsWith('/login') && path !== '/login';
    if (status >= 500 || redPage || errors.length > before || kickedToLogin || status === 404) {
      problems.push({
        role: role.email,
        path,
        status,
        finalUrl,
        redPage,
        kickedToLogin,
        errors: errors.slice(before),
        sample: text.replace(/\s+/g, ' ').slice(0, 120),
      });
    }
  }
  console.log(`${role.email}: login ${login.status} | problems so far ${problems.length}`);
  await page.close();
}

await browser.close();
console.log('--- problems ---');
console.log(JSON.stringify(problems, null, 1));
