import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 430, height: 900 } });
const page = await browser.newPage();
await page.setCookie({ name: 'cms_customer', value: 'verify-c-modifiers-token-0123456789', domain: 'localhost', path: '/' });
const sse = [];
page.on('response', (res) => { if (res.url().includes('/api/events')) sse.push([res.status(), res.url()]); });
await page.goto('http://localhost:3000/c', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 4000));
console.log('sse responses', JSON.stringify(sse));
const res = await page.evaluate(async () => {
  const r = await fetch('/api/events?branch=00000000-0000-4000-8000-000000000010', { headers: { accept: 'text/event-stream' } });
  const reader = r.body.getReader();
  const { value } = await reader.read();
  reader.cancel();
  return [r.status, new TextDecoder().decode(value || new Uint8Array()).slice(0, 120)];
});
console.log('direct sse', JSON.stringify(res));
await browser.close();
