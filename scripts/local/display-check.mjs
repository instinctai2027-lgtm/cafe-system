import pg from 'pg';
import puppeteer from 'puppeteer-core';

const BASE = process.env.DISPLAY_BASE ?? 'http://localhost:3000';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();

const { rows: cashierRows } = await c.query(
  `select u.id, u.display_token, u.full_name from users u join user_branches ub on ub.user_id = u.id
    where u.display_token is not null and ub.branch_id = '00000000-0000-4000-8000-000000000010' limit 1`);
const cashier = cashierRows[0];
const { rows: orderRows } = await c.query(
  `select id, order_number from orders where branch_id = '00000000-0000-4000-8000-000000000010' order by order_number desc limit 1`);
const order = orderRows[0];
const { rows: branchRows } = await c.query(`select tenant_id from branches where id = '00000000-0000-4000-8000-000000000010'`);
const tenantId = branchRows[0].tenant_id;
const BRANCH = '00000000-0000-4000-8000-000000000010';
console.log('cashier', cashier.full_name, 'order', order.order_number);

await c.query(`delete from display_state`);
await c.query(`delete from manager_calls where branch_id = $1`, [BRANCH]);
await c.query(`update orders set status = 'SUBMITTED', updated_at = now() where id = $1`, [order.id]);
await c.query(
  `insert into display_state (tenant_id, branch_id, order_id, user_id, payment_mode, draft)
   values ($1,$2,$3,$4,'INSTAPAY',$5)`,
  [tenantId, BRANCH, order.id, cashier.id, JSON.stringify({
    items: [{ name: 'Espresso', quantity: 1, unitMinor: 4500, lineTotalMinor: 5500 }],
    subtotalMinor: 5500, serviceChargeMinor: 0, taxMinor: 0, discountMinor: 0, totalMinor: 5500,
  })],
);

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  defaultViewport: { width: 900, height: 1100 },
});
const page = await browser.newPage();
await page.goto(`${BASE}/display/${cashier.display_token}`, { waitUntil: 'networkidle2' });
const text = () => page.evaluate(() => document.body.innerText);
await new Promise((r) => setTimeout(r, 2000));
console.log('1) payment slip:', /إنستاباي|InstaPay/i.test(await text()));
await page.screenshot({ path: '/tmp/disp-1-payment.png' });

await c.query(`update orders set status = 'READY', updated_at = now() where id = $1`, [order.id]);
await new Promise((r) => setTimeout(r, 3000));
const readyText = await text();
console.log('2) ready title:', /طلبك جاهز|order is ready/i.test(readyText), '| number shown:', readyText.includes(String(order.order_number)));
await page.screenshot({ path: '/tmp/disp-2-ready.png' });

await c.query(
  `insert into manager_calls (tenant_id, branch_id, called_by_user_id, called_by_name) values ($1,$2,$3,$4)`,
  [tenantId, BRANCH, cashier.id, cashier.full_name]);
await new Promise((r) => setTimeout(r, 3000));
console.log('3) manager banner:', /تم طلب المدير|manager has been called/i.test(await text()));
await page.screenshot({ path: '/tmp/disp-3-manager.png' });
await c.query(`delete from manager_calls where branch_id = $1`, [BRANCH]);

await c.query(`update orders set status = 'PAID', updated_at = now() - interval '20 seconds' where id = $1`, [order.id]);
await new Promise((r) => setTimeout(r, 4000));
const afterText = await text();
console.log('4) back to welcome:', /أهلاً|welcome/i.test(afterText));
console.log('   no payment slip:', !/إنستاباي|InstaPay/i.test(afterText));
console.log('   no ready leftover:', !/طلبك جاهز/i.test(afterText));
await page.screenshot({ path: '/tmp/disp-4-welcome.png' });
const { rows: state } = await c.query(`select order_id, draft, payment_mode from display_state`);
console.log('5) pointer cleared:', JSON.stringify(state[0]));

await browser.close();
await c.end();
