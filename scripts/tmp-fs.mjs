import puppeteer from 'puppeteer-core';
const BASE = 'http://127.0.0.1:3100';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'], headless: 'new', defaultViewport: { width: 1280, height: 800 } });
const out = {};
try {
  const page = await browser.newPage();
  // Display screen
  await page.goto(`${BASE}/display/seed-display-zayed-cashier-3a7d95`, { waitUntil: 'networkidle2' });
  out.displayButton = await page.evaluate(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label')?.includes('ملء'));
    return b ? { label: b.getAttribute('aria-label'), w: Math.round(b.getBoundingClientRect().width) } : null;
  });
  await page.screenshot({ path: '/downloads/screens/fs-1-display.png' });
  // Fullscreen in headless needs a gesture; call the API directly to prove the class hook.
  out.displayFullscreen = await page.evaluate(async () => {
    const b = [...document.querySelectorAll('button')].find((x) => x.getAttribute('aria-label')?.includes('ملء'));
    if (!b) return 'no button';
    try { await b.click(); } catch {}
    await new Promise((r) => setTimeout(r, 400));
    return Boolean(document.fullscreenElement);
  });

  await page.goto(`${BASE}/pickup/seed-kiosk-zayed-shared-2b6d41e8`, { waitUntil: 'networkidle2' });
  out.pickupButton = await page.evaluate(() => [...document.querySelectorAll('button')].some((x) => x.getAttribute('aria-label')?.includes('ملء')));

  await page.goto(`${BASE}/login`, { waitUntil: 'networkidle2' });
  await page.type('input[type="email"]', 'manager.zayed@demo.local');
  await page.type('input[autocomplete="current-password"]', 'Demo#Pass1');
  await Promise.all([page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 30000 }).catch(() => {}), page.click('button[type="submit"]')]);
  await page.goto(`${BASE}/cashier?branch=00000000-0000-4000-8000-000000000011`, { waitUntil: 'networkidle2' });
  out.cashierButton = await page.evaluate(() => [...document.querySelectorAll('button')].some((x) => x.getAttribute('aria-label')?.includes('ملء')));
  out.headerMarked = await page.evaluate(() => Boolean(document.querySelector('header[data-app-chrome]')));
  await page.screenshot({ path: '/downloads/screens/fs-2-cashier.png' });
  console.log(JSON.stringify(out));
} finally { await browser.close(); }
