import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';
const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1300, height: 1000 } });
const page = await browser.newPage();
await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await page.evaluate(async () => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password: 'CafeDemo12345' }) });
});
await page.goto(`${BASE}/admin/orders?branch=${ids.branchId}`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 2500));
const clicked = await page.evaluate(() => {
  const links = [...document.querySelectorAll('tbody a')];
  const target = links[links.length - 1];
  if (!target) return false;
  target.click();
  return true;
});
await new Promise((r) => setTimeout(r, 3000));
const text = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
console.log('row clicked:', clicked);
console.log('subtotal row:', /المجموع الفرعي/.test(text), '| total row:', /الإجمالي/.test(text), '| paid row:', /المدفوع/.test(text), '| due row:', /المتبقي/.test(text));
console.log('edit button present:', /تعديل/.test(text), '| url:', page.url().slice(0, 90));
await page.screenshot({ path: '/downloads/qa-register-detail.png', fullPage: true });
const editHref = await page.evaluate(() => {
  const link = [...document.querySelectorAll('a')].find((a) => (a.textContent || '').trim() === 'تعديل');
  return link?.getAttribute('href') ?? null;
});
console.log('edit link:', editHref);
if (editHref) {
  await page.goto(`${BASE}${editHref}`, { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 3500));
  const tillText = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
  console.log('till opened on the bill with the edit button:', /تعديل الأصناف/.test(tillText), '| snippet:', tillText.slice(0, 140));
}
await browser.close();
