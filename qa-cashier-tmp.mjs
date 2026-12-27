import puppeteer from 'puppeteer-core';
import { writeFileSync } from 'node:fs';
const BASE = 'http://127.0.0.1:3000';
const steps = [];
const shot = async (page, name) => { await page.screenshot({ path: `/downloads/qa-${name}.png` }); };
const note = (step, detail) => { steps.push({ step, ...detail }); console.log(JSON.stringify({ step, ...detail })); };

const login = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'cashier.zayed@demo.local', password: 'Demo#Pass1' }) });
const cookie = /cms_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')[1];

const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 950 });
await page.setCookie({ name: 'cms_session', value: cookie, domain: '127.0.0.1', path: '/' });
const consoleErrors = [];
page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text().slice(0, 200)); });
page.on('pageerror', (err) => consoleErrors.push('pageerror: ' + String(err).slice(0, 200)));

const res = await page.goto(`${BASE}/cashier`, { waitUntil: 'domcontentloaded' });
await new Promise((r) => setTimeout(r, 1200));
note('open cashier', { status: res.status() });
await shot(page, 'cashier-01');

// What does the cashier see? Record the visible buttons and the shift state.
const state = await page.evaluate(() => ({
  bodyText: document.body.innerText.slice(0, 900),
  buttons: [...document.querySelectorAll('button')].map((b) => b.innerText.trim()).filter(Boolean).slice(0, 25),
}));
note('cashier state', { buttons: state.buttons });
writeFileSync('/tmp/qa-cashier-state.json', JSON.stringify(state, null, 1));
note('console errors', { errors: consoleErrors.slice(0, 5) });
await browser.close();
