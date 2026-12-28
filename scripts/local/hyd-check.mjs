import puppeteer from 'puppeteer-core';
const BASE = process.env.BASE ?? 'http://127.0.0.1:3100';
const PASSWORD = process.env.PW ?? 'Demo1234!';
async function session(email) {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
  if (res.status !== 200) throw new Error(`login ${email} -> ${res.status}`);
  return (res.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]);
}
const cookies = await session(process.env.EMAIL ?? 'manager.maadi@demo.local');
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'], defaultViewport: { width: 1366, height: 900 } });
const page = await browser.newPage();
await page.setCookie(...cookies.map((c) => { const i = c.indexOf('='); return { name: c.slice(0, i), value: c.slice(i + 1), domain: '127.0.0.1', path: '/' }; }));
const logs = [];
page.on('console', (m) => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => logs.push(`[pageerror] ${e.message}`));
let bad = 0;
for (const path of ['/admin/dashboard', '/reports', '/admin/refunds', '/cashier', '/kitchen', '/admin/orders']) {
  logs.length = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 30000 });
      break;
    } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  await new Promise((r) => setTimeout(r, 2500));
  const hyd = logs.filter((l) => /hydrat|418|423|425|did not match/i.test(l));
  const errs = logs.filter((l) => /\[error\]|\[pageerror\]/.test(l) && !/hydrat|418|423|425|did not match/i.test(l));
  if (hyd.length || errs.length) bad++;
  console.log(`${path} url=${new URL(page.url()).pathname} hydration=${hyd.length} errors=${errs.length}`);
  hyd.slice(0, 2).forEach((l) => console.log('   HYD: ' + l.slice(0, 400)));
  errs.slice(0, 3).forEach((l) => console.log('   ERR: ' + l.slice(0, 300)));
}
console.log(bad === 0 ? 'CLEAN: zero hydration/console errors' : `PROBLEM on ${bad} page(s)`);
await browser.close();
