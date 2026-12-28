import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1000 } });
const page = await browser.newPage();
const violations = [];
page.on('console', (m) => {
  const text = m.text();
  if (/Content Security Policy|Refused to (load|execute|apply)/i.test(text)) violations.push(text.slice(0, 200));
});
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password }) });
}, process.env.SEED_PASSWORD ?? 'CafeDemo12345');

const header = await page.evaluate(async () => {
  const res = await fetch('/admin/menu');
  return res.headers.get('content-security-policy');
});
console.log('CSP header:', header);
console.log('has nonce:', /nonce-[A-Za-z0-9+/=]+/.test(header ?? ''), '| has unsafe-inline for scripts:', /script-src[^;]*unsafe-inline/.test(header ?? ''));

for (const path of ['/admin/menu', '/cashier', '/kitchen', '/reports', '/admin/menu/modifiers']) {
  violations.length = 0;
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  const text = await page.evaluate(() => document.body.innerText.slice(0, 80));
  console.log(`${path}: violations=${violations.length} rendered="${text.replace(/\s+/g, ' ').slice(0, 40)}"`);
  if (violations.length) console.log('   ', violations.slice(0, 2).join(' | '));
}

// The customer side, unauthenticated.
for (const path of ['/shop', '/t/maadi-1']) {
  violations.length = 0;
  await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded' });
  await sleep(2000);
  console.log(`${path}: violations=${violations.length}`);
  if (violations.length) console.log('   ', violations.slice(0, 2).join(' | '));
}
await browser.close();
