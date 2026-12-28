import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1100 } });
const page = await browser.newPage();
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password }) });
}, process.env.SEED_PASSWORD ?? 'CafeDemo12345');
await page.goto(`${BASE}/admin/menu`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2500));
await page.evaluate(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /إضافة قسم|Add a section/.test(b.textContent || ''));
  if (btn) btn.click();
});
await new Promise((r) => setTimeout(r, 900));
const dialog = await page.evaluate(() => {
  const nodes = [...document.querySelectorAll('form, [role="dialog"]')];
  const form = nodes[nodes.length - 1];
  if (!form) return { found: false, html: document.body.innerHTML.slice(0, 600) };
  return {
    found: true,
    tag: form.tagName,
    buttons: [...form.querySelectorAll('button')].map((b) => ({ text: (b.textContent || '').trim(), type: b.type })),
    inputs: [...form.querySelectorAll('input')].map((i) => ({ type: i.type, name: i.name, placeholder: i.placeholder })),
    html: form.outerHTML.slice(0, 700),
  };
});
console.log(JSON.stringify(dialog, null, 1).slice(0, 1600));
await browser.close();
