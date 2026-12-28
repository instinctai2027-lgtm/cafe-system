import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';

const BASE = 'http://127.0.0.1:3100';
const PAGES = ['/admin/dashboard', '/reports', '/admin/refunds'];
/** Buttons that would move money or cancel work: clicked never, listed as skipped. */
const UNSAFE = /استرداد|إلغاء|حذف|إقفال|دفع|تسليم|void|cancel|delete|refund|close|pay/i;

const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Demo1234!' }),
  });
  if (r.status !== 200) throw new Error(`login ${email} ${r.status}`);
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const jarOf = (cookie) =>
  cookie.split('; ').map((c) => {
    const i = c.indexOf('=');
    return { name: c.slice(0, i), value: c.slice(i + 1), domain: '127.0.0.1', path: '/' };
  });

const cookie = await login('manager.maadi@demo.local');
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 1366, height: 1000 },
});
const page = await browser.newPage();
await page.setCookie(...jarOf(cookie));

const results = [];
const apiFails = [];
page.on('response', async (res) => {
  const url = res.url();
  if (!url.includes('/api/') || res.status() < 400) return;
  let body = '';
  try { body = (await res.text()).slice(0, 160); } catch { /* body gone */ }
  apiFails.push(`${res.status()} ${res.request().method()} ${new URL(url).pathname} ${body}`);
});

for (const path of PAGES) {
  await page.goto(BASE + path, { waitUntil: 'load', timeout: 60000 }).catch(() => {});
  await new Promise((r) => setTimeout(r, 2500));

  const items = await page.evaluate(() =>
    [...document.querySelectorAll('main a[href], main button')].map((el) => ({
      tag: el.tagName,
      href: el.getAttribute('href') ?? '',
      label: (el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40),
    })),
  );

  const seen = new Set();
  for (const item of items) {
    if (!item.label && !item.href) continue;
    const key = `${item.tag}:${item.href}:${item.label}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (item.tag === 'A') {
      if (!item.href.startsWith('/') || item.href === path) continue;
      // A download is not a page: ask the endpoint itself and read its answer.
      if (item.href.startsWith('/api/')) {
        const answer = await page.evaluate(async (href) => {
          const res = await fetch(href, { credentials: 'same-origin' });
          const body = await res.text();
          return { status: res.status, type: res.headers.get('content-type') ?? '', rows: body.split('\n').length };
        }, item.href);
        results.push({
          page: path,
          control: `download ${item.label} -> ${item.href.split('?')[1] ?? item.href}`,
          result:
            answer.status === 200 && answer.type.includes('csv') && answer.rows > 1
              ? `PASS (${answer.rows - 1} rows)`
              : `FAIL (${answer.status} ${answer.type})`,
        });
        continue;
      }
      apiFails.length = 0;
      const res = await page.goto(BASE + item.href, { waitUntil: 'load', timeout: 45000 }).catch(() => null);
      await new Promise((r) => setTimeout(r, 800));
      const text = await page.evaluate(() => document.body.innerText.slice(0, 400));
      const broken = /Application error|Internal Server Error|404|This page could not be found/i.test(text);
      const status = res?.status() ?? 0;
      results.push({
        page: path,
        control: `link ${item.label || item.href} → ${item.href}`,
        result: status >= 200 && status < 400 && !broken ? 'PASS' : `FAIL (${status}${broken ? ', error page' : ''})`,
      });
      await page.goto(BASE + path, { waitUntil: 'load', timeout: 45000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 800));
      continue;
    }

    // A button: click it, watch what the app asks the server, then reset the page.
    if (UNSAFE.test(item.label)) {
      results.push({ page: path, control: `button ${item.label}`, result: 'SKIPPED (would move money or cancel work)' });
      continue;
    }
    apiFails.length = 0;
    const clicked = await page.evaluate((label) => {
      const button = [...document.querySelectorAll('main button')].find(
        (b) => (b.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40) === label,
      );
      if (!button) return false;
      button.click();
      return true;
    }, item.label);
    await new Promise((r) => setTimeout(r, 1800));
    const text = await page.evaluate(() => document.body.innerText.slice(0, 300));
    const broke = /Application error|Internal Server Error/i.test(text);
    results.push({
      page: path,
      control: `button ${item.label}`,
      result: !clicked ? 'FAIL (not found)' : broke ? 'FAIL (error page)' : apiFails.length ? `FAIL (${apiFails[0]})` : 'PASS',
    });
    await page.goto(BASE + path, { waitUntil: 'load', timeout: 45000 }).catch(() => {});
    await new Promise((r) => setTimeout(r, 800));
  }
}

writeFileSync('/tmp/admin-tour.json', JSON.stringify(results, null, 1));
const fails = results.filter((r) => r.result.startsWith('FAIL'));
console.log(`checked ${results.length} controls on ${PAGES.length} pages`);
console.log(`FAIL: ${fails.length} | SKIPPED: ${results.filter((r) => r.result.startsWith('SKIPPED')).length}`);
for (const row of results) console.log(`${row.result.padEnd(12)} ${row.page} :: ${row.control}`);
await browser.close();
