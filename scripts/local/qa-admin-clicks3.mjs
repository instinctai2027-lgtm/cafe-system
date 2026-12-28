import puppeteer from 'puppeteer-core';
const BASE = 'http://localhost:3000';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'], defaultViewport: { width: 1400, height: 1100 } });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('pageerror', e.message.slice(0, 100)));

async function safe(fn, ...args) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await page.evaluate(fn, ...args);
    } catch (error) {
      console.log('retry after:', error.message.slice(0, 60));
      await sleep(800);
    }
  }
  return 'failed';
}

await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
await safe(async (password) => {
  await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password }) });
}, process.env.SEED_PASSWORD ?? 'CafeDemo12345');
await page.goto(`${BASE}/admin/menu`, { waitUntil: 'domcontentloaded' });
await sleep(2500);

const stamp = String(Date.now()).slice(-4);
const productName = `QA UI ${stamp}`;
console.log('1 add:', await safe((name, sku) => {
  const form = [...document.querySelectorAll('form')].find((f) => /إضافة صنف|Add a product/.test(f.textContent || ''));
  if (!form) return 'no form';
  const inputs = [...form.querySelectorAll('input')];
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
  const fill = (el, value) => { setter.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); };
  fill(inputs[0], name);
  if (inputs[1]) fill(inputs[1], sku);
  const price = inputs.find((i) => i.inputMode === 'decimal' || i.inputMode === 'numeric') ?? inputs[2];
  if (price) fill(price, '25');
  const submit = [...form.querySelectorAll('button')].find((b) => b.type === 'submit');
  submit.click();
  return 'submitted';
}, productName, `QAUI-${stamp}`));
await sleep(3000);
await page.reload({ waitUntil: 'domcontentloaded' });
await sleep(2500);
let text = await safe(() => document.body.innerText);
console.log('   visible after reload:', String(text).includes(productName));
await page.screenshot({ path: '/tmp/qa-admin-product.png' });

console.log('2 delete:', await safe((name) => {
  const row = [...document.querySelectorAll('li')].find((li) => (li.textContent || '').includes(name) && !li.querySelector('ul'));
  if (!row) return 'row missing';
  const btn = [...row.querySelectorAll('button')].find((b) => /^×$|حذف|Delete/.test((b.textContent || '').trim()));
  if (!btn) return 'no button';
  btn.click();
  return 'clicked';
}, productName));
await sleep(1000);
console.log('   confirm:', await safe(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /^(احذف|حذف|Delete|نعم|تأكيد|موافق)/.test((b.textContent || '').trim()));
  if (!btn) return 'no dialog';
  btn.click();
  return 'confirmed';
}));
await sleep(2500);
await page.reload({ waitUntil: 'domcontentloaded' });
await sleep(2000);
text = await safe(() => document.body.innerText);
console.log('   gone after reload:', !String(text).includes(productName));

// Sections: open the dialog and read the form it renders.
console.log('3 section dialog:', await safe(() => {
  const btn = [...document.querySelectorAll('button')].find((b) => /إضافة قسم|Add a section/.test(b.textContent || ''));
  if (!btn) return 'no button';
  btn.click();
  return 'opened';
}));
await sleep(1000);
const dialog = await safe(() => {
  const forms = [...document.querySelectorAll('form')].map((f) => ({
    label: (f.textContent || '').replace(/\s+/g, ' ').slice(0, 40),
    submit: [...f.querySelectorAll('button')].filter((b) => b.type === 'submit').map((b) => (b.textContent || '').trim()),
    inputs: f.querySelectorAll('input').length,
  }));
  return JSON.stringify(forms);
});
console.log('   forms:', String(dialog).slice(0, 500));
await page.screenshot({ path: '/tmp/qa-admin-section.png' });
await browser.close();
