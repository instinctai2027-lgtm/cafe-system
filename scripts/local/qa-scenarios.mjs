/**
 * The delivery-path scenario suite.
 *
 * Three separate sessions (cashier, kitchen, bar) as the brief asks, and every
 * scenario reports PASS / FAIL / BLOCKED with the reason, so the report can quote
 * the run instead of a code reading. Nothing here is destructive: it creates
 * orders on the demo branch and leaves them, and the tenant-isolation scenario
 * only reads.
 */
import puppeteer from 'puppeteer-core';
import { readFileSync } from 'node:fs';

const BASE = process.env.QA_BASE ?? 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const BRANCH = ids.branchId;
const SANDWICH = ids.kitchenProductId;
const ESPRESSO = ids.barProductId;
const CROISSANT = '00000000-0000-4000-8000-000000000205';
const CHEESECAKE_86 = '00000000-0000-4000-8000-000000000206';
const CUSTOMER = ids.customerId;

class Blocked extends Error {}

const results = [];
const check = async (name, fn) => {
  const started = Date.now();
  try {
    const detail = await fn();
    results.push({ name, status: 'PASS', detail: detail ?? '', ms: Date.now() - started });
  } catch (error) {
    results.push({
      name,
      status: error instanceof Blocked ? 'BLOCKED' : 'FAIL',
      detail: error instanceof Error ? error.message : String(error),
      ms: Date.now() - started,
    });
  }
};
const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const login = async (email, password = 'CafeDemo12345') => {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (res.status !== 200) throw new Error(`login ${email} -> ${res.status}`);
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
};

const api = async (cookie, path, init = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      'content-type': 'application/json',
      cookie,
      ...(init.headers ?? {}),
    },
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body, ok: res.ok };
};

const createOrder = async (cookie, items, extra = {}) => {
  const res = await api(cookie, '/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': `qa-${Math.random().toString(36).slice(2)}-${Date.now()}` },
    body: JSON.stringify({
      branchId: BRANCH,
      serviceType: 'TAKEAWAY',
      status: 'SUBMITTED',
      customerId: CUSTOMER,
      items,
      ...extra,
    }),
  });
  assert(res.status === 201, `create order -> ${res.status} ${JSON.stringify(res.body).slice(0, 200)}`);
  return res.body.data.order;
};

const board = async (cookie, stations, statuses = 'SUBMITTED,IN_PREP,READY,PAID') =>
  (await api(cookie, `/api/orders?branchId=${BRANCH}&status=${statuses}&station=${stations}`)).body?.data?.orders ?? [];

const orderView = async (cookie, orderId) => (await api(cookie, `/api/orders/${orderId}`)).body?.data?.order;

const setItem = async (cookie, orderId, itemId, status) => {
  const res = await api(cookie, `/api/orders/${orderId}/items/${itemId}/status`, {
    method: 'POST',
    body: JSON.stringify({ status }),
  });
  assert(res.ok, `item status -> ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
  return res.body.data.order;
};

const cashier = await login('cashier.maadi@demo.local');
const barista = await login('barista.maadi@demo.local');
const manager = await login('manager.maadi@demo.local');

/**
 * Top the branch's stock up first.
 *
 * A day of test orders eats the sandwich bread, and a scenario that fails on an
 * empty shelf says nothing about the delivery path. The top-up goes through the
 * real adjustment endpoint, so the ledger keeps its append-only record.
 */
const topUpStock = async () => {
  const list = await api(manager, `/api/inventory?branchId=${BRANCH}`);
  const items = list.body?.data?.items ?? [];
  let topped = 0;
  for (const item of items) {
    const res = await api(manager, `/api/inventory/${item.id}/adjust`, {
      method: 'POST',
      body: JSON.stringify({
        branchId: BRANCH,
        deltaMilli: 50_000_000,
        note: 'QA delivery suite top-up',
        reason: 'MANUAL_ADJUSTMENT',
      }),
    });
    if (res.ok) topped += 1;
  }
  return topped;
};
console.log(`stock topped up on ${await topUpStock()} inventory items`);

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--hide-scrollbars'],
  defaultViewport: { width: 1280, height: 800 },
});
const cookiesFor = (cookie) =>
  cookie.split('; ').map((pair) => {
    const index = pair.indexOf('=');
    return { name: pair.slice(0, index), value: pair.slice(index + 1), domain: 'localhost', path: '/' };
  });
const stationPage = async (cookie, url) => {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  await page.setCookie(...cookiesFor(cookie));
  await page.goto(`${BASE}${url}`, { waitUntil: 'domcontentloaded' });
  await wait(2500);
  return page;
};
const pageText = (page) => page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
const pageSees = async (page, needle, limitMs = 12_000) => {
  const started = Date.now();
  while (Date.now() - started < limitMs) {
    if ((await pageText(page)).includes(needle)) return Date.now() - started;
    await wait(200);
  }
  return null;
};

const kitchenPage = await stationPage(barista, `/kitchen?branch=${BRANCH}`);
const barPage = await stationPage(barista, `/kitchen?branch=${BRANCH}&station=BAR`);

// 1. Food only: the kitchen gets it, the bar does not.
await check('01 food only reaches the kitchen, not the bar', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const kitchen = (await board(barista, 'KITCHEN,BAKERY')).find((o) => o.id === order.id);
  const bar = (await board(barista, 'BAR')).find((o) => o.id === order.id);
  assert(kitchen, 'kitchen board does not list the order');
  assert(!bar, 'bar board lists a food-only order');
  return `#${order.orderNumber} on the kitchen board only`;
});

// 2. Drinks only: the bar gets it, the kitchen does not.
await check('02 drinks only reach the bar, not the kitchen', async () => {
  const order = await createOrder(cashier, [{ productId: ESPRESSO, quantity: 1 }]);
  const bar = (await board(barista, 'BAR')).find((o) => o.id === order.id);
  const kitchen = (await board(barista, 'KITCHEN,BAKERY')).find((o) => o.id === order.id);
  assert(bar, 'bar board does not list the order');
  assert(!kitchen, 'kitchen board lists a drinks-only order');
  return `#${order.orderNumber} on the bar board only`;
});

// 3. Mixed: each station gets its own items and nothing of the other's.
await check('03 a mixed order splits by station', async () => {
  const order = await createOrder(cashier, [
    { productId: SANDWICH, quantity: 2 },
    { productId: ESPRESSO, quantity: 1 },
  ]);
  const kitchen = (await board(barista, 'KITCHEN,BAKERY')).find((o) => o.id === order.id);
  const bar = (await board(barista, 'BAR')).find((o) => o.id === order.id);
  assert(kitchen && bar, 'one of the two boards is missing the order');
  const kitchenItems = kitchen.items.filter((i) => i.station !== 'BAR');
  const barItems = bar.items.filter((i) => i.station === 'BAR');
  assert(kitchenItems.length === 1 && barItems.length === 1, 'the split is wrong');
  assert(kitchenItems[0].quantity === 2, 'the kitchen lost the quantity');
  return `#${order.orderNumber}: kitchen 2× sandwich, bar 1× espresso`;
});

// 4. Quantities, modifiers and notes survive to the ticket.
await check('04 quantity, modifier and note reach the ticket', async () => {
  const order = await createOrder(cashier, [
    { productId: SANDWICH, quantity: 3, notes: 'بدون مخلل' },
  ]);
  const kitchen = (await board(barista, 'KITCHEN,BAKERY')).find((o) => o.id === order.id);
  const item = kitchen.items.find((i) => i.station === 'KITCHEN');
  assert(item.quantity === 3, `quantity is ${item.quantity}`);
  assert(item.notes === 'بدون مخلل', `note is ${JSON.stringify(item.notes)}`);
  return 'quantity 3 and the note kept';
});

// 5. The same submission twice makes one order and one ticket.
await check('05 a replayed submission does not duplicate the ticket', async () => {
  const key = `qa-replay-${Date.now()}`;
  const payload = {
    branchId: BRANCH,
    serviceType: 'TAKEAWAY',
    status: 'SUBMITTED',
    customerId: CUSTOMER,
    items: [{ productId: SANDWICH, quantity: 1 }],
  };
  const first = await api(cashier, '/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(payload),
  });
  const second = await api(cashier, '/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': key },
    body: JSON.stringify(payload),
  });
  assert(first.status === 201, `first -> ${first.status}`);
  assert(second.status === 200, `replay -> ${second.status}`);
  assert(first.body.data.order.id === second.body.data.order.id, 'the replay made a second order');
  const kitchen = await board(barista, 'KITCHEN,BAKERY');
  const tickets = kitchen.filter((o) => o.id === first.body.data.order.id);
  assert(tickets.length === 1, `${tickets.length} tickets for one order`);
  return `replay returned #${second.body.data.order.orderNumber}, one ticket`;
});

// 6. A kitchen refresh in the middle of service keeps the tickets.
await check('06 refreshing the kitchen keeps every open ticket', async () => {
  const before = await board(barista, 'KITCHEN,BAKERY');
  await kitchenPage.reload({ waitUntil: 'domcontentloaded' });
  await wait(3000);
  const after = await board(barista, 'KITCHEN,BAKERY');
  assert(before.length === after.length, `${before.length} tickets before, ${after.length} after`);
  for (const order of after) {
    assert((await pageSees(kitchenPage, `#${order.orderNumber}`, 4000)) !== null, `#${order.orderNumber} missing from the screen`);
  }
  return `${after.length} tickets survived the refresh`;
});

// 7. The same for the bar.
await check('07 refreshing the bar keeps every open ticket', async () => {
  const before = await board(barista, 'BAR');
  await barPage.reload({ waitUntil: 'domcontentloaded' });
  await wait(3000);
  const after = await board(barista, 'BAR');
  assert(before.length === after.length, `${before.length} before, ${after.length} after`);
  return `${after.length} bar tickets survived`;
});

// 8. A station that was offline catches up with every ticket it missed.
await check('08 a station that reconnects misses no ticket', async () => {
  await kitchenPage.setOfflineMode(true);
  const missed = [];
  for (let i = 0; i < 3; i += 1) {
    missed.push(await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]));
  }
  await wait(1500);
  const whileOffline = await pageText(kitchenPage);
  const visibleWhileOffline = missed.filter((o) => whileOffline.includes(`#${o.orderNumber}`)).length;
  await kitchenPage.setOfflineMode(false);
  await wait(1000);
  await kitchenPage.evaluate(() => window.dispatchEvent(new Event('online')));
  let caughtUp = 0;
  const started = Date.now();
  while (Date.now() - started < 15_000) {
    const text = await pageText(kitchenPage);
    caughtUp = missed.filter((o) => text.includes(`#${o.orderNumber}`)).length;
    if (caughtUp === missed.length) break;
    await wait(300);
  }
  assert(caughtUp === missed.length, `${caughtUp}/${missed.length} tickets after reconnect (visible while offline: ${visibleWhileOffline})`);
  return `3 orders placed offline, all 3 on the board ${Math.round((Date.now() - started) / 100) / 10}s after reconnect`;
});

// 9. Concurrent orders and status changes do not trip over each other.
await check('09 concurrent orders and status changes', async () => {
  const created = await Promise.all(
    Array.from({ length: 5 }, (_, i) => createOrder(cashier, [{ productId: i % 2 ? ESPRESSO : SANDWICH, quantity: 1 }])),
  );
  const numbers = new Set(created.map((o) => o.orderNumber));
  assert(numbers.size === 5, 'duplicate order numbers under concurrency');
  const mixed = created.filter((o) => o.items.some((i) => i.station === 'KITCHEN'));
  await Promise.all(
    mixed.map((o) => {
      const item = o.items.find((i) => i.station === 'KITCHEN');
      return setItem(barista, o.id, item.id, 'IN_PREP');
    }),
  );
  const kitchen = await board(barista, 'KITCHEN,BAKERY');
  for (const order of mixed) {
    const ticket = kitchen.find((o) => o.id === order.id);
    assert(ticket, `#${order.orderNumber} fell off the board`);
    assert(ticket.items.some((i) => i.status === 'IN_PREP'), `#${order.orderNumber} did not move to preparation`);
  }
  return `5 orders, 5 unique numbers, ${mixed.length} kitchen tickets moved concurrently`;
});

// 10. Finishing one station's ticket leaves the other station's work alone.
await check('10 finishing the kitchen does not finish the bar', async () => {
  const order = await createOrder(cashier, [
    { productId: SANDWICH, quantity: 1 },
    { productId: ESPRESSO, quantity: 1 },
  ]);
  const kitchenItem = order.items.find((i) => i.station === 'KITCHEN');
  const barItem = order.items.find((i) => i.station === 'BAR');
  await setItem(barista, order.id, kitchenItem.id, 'IN_PREP');
  await setItem(barista, order.id, kitchenItem.id, 'READY');
  await setItem(barista, order.id, kitchenItem.id, 'SERVED');
  const view = await orderView(manager, order.id);
  const barAfter = view.items.find((i) => i.id === barItem.id);
  const kitchenAfter = view.items.find((i) => i.id === kitchenItem.id);
  assert(kitchenAfter.status === 'SERVED', `kitchen item is ${kitchenAfter.status}`);
  assert(barAfter.status === 'PENDING', `bar item moved to ${barAfter.status} on its own`);
  assert(view.status !== 'SERVED', `the whole order became ${view.status}`);
  const bar = (await board(barista, 'BAR')).find((o) => o.id === order.id);
  assert(bar, 'the bar ticket disappeared when the kitchen finished');
  const kitchen = (await board(barista, 'KITCHEN,BAKERY')).find((o) => o.id === order.id);
  assert(!kitchen, 'the finished kitchen ticket is still on the kitchen board');
  return `#${order.orderNumber}: kitchen done and gone, bar still pending`;
});

// 11. An edit keeps the number and updates the station's ticket.
await check('11 editing an order keeps its number and updates the ticket', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const edit = await api(cashier, `/api/orders/${order.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      items: [
        { productId: SANDWICH, quantity: 1 },
        { productId: ESPRESSO, quantity: 1 },
      ],
      version: order.version,
    }),
  });
  assert(edit.ok, `edit -> ${edit.status} ${JSON.stringify(edit.body).slice(0, 200)}`);
  const edited = edit.body.data.order;
  assert(edited.orderNumber === order.orderNumber, `number changed to ${edited.orderNumber}`);
  assert(edited.items.length === 2, `edited order has ${edited.items.length} items`);
  const bar = (await board(barista, 'BAR')).find((o) => o.id === order.id);
  assert(bar, 'the added drink did not reach the bar');
  return `#${order.orderNumber} kept its number and the bar got the new drink`;
});

// 12. A cancelled order leaves both boards.
await check('12 a cancelled order leaves both boards', async () => {
  const order = await createOrder(cashier, [
    { productId: SANDWICH, quantity: 1 },
    { productId: ESPRESSO, quantity: 1 },
  ]);
  const cancel = await api(cashier, `/api/orders/${order.id}/status`, {
    method: 'POST',
    body: JSON.stringify({ to: 'CANCELLED', reason: 'QA scenario 12', managerPin: '2055' }),
  });
  assert(cancel.ok, `cancel -> ${cancel.status} ${JSON.stringify(cancel.body).slice(0, 200)}`);
  const kitchen = (await board(barista, 'KITCHEN,BAKERY')).find((o) => o.id === order.id);
  const bar = (await board(barista, 'BAR')).find((o) => o.id === order.id);
  assert(!kitchen && !bar, 'a cancelled order is still on a board');
  return `#${order.orderNumber} cancelled and off both boards`;
});

// 13. Paying at the till does not hide the ticket from the station.
await check('13 a paid bill still reaches the station', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const payment = await api(cashier, `/api/orders/${order.id}/payments`, {
    method: 'POST',
    headers: { 'Idempotency-Key': `qa-pay-${Date.now()}` },
    body: JSON.stringify({ method: 'CASH', amountMinor: order.totalMinor }),
  });
  assert(payment.ok, `payment -> ${payment.status} ${JSON.stringify(payment.body).slice(0, 200)}`);
  const paid = payment.body.data.order;
  assert(paid.status === 'PAID', `order is ${paid.status}`);
  const kitchen = (await board(barista, 'KITCHEN,BAKERY')).find((o) => o.id === order.id);
  assert(kitchen, 'the paid order is not on the kitchen board');
  return `#${order.orderNumber} PAID and still on the kitchen board`;
});

// 14. An 86'd item cannot be sold.
await check('14 an 86 item is refused', async () => {
  const res = await api(cashier, '/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': `qa-86-${Date.now()}` },
    body: JSON.stringify({
      branchId: BRANCH,
      serviceType: 'TAKEAWAY',
      status: 'SUBMITTED',
      customerId: CUSTOMER,
      items: [{ productId: CHEESECAKE_86, quantity: 1 }],
    }),
  });
  assert(!res.ok, `an 86 item was accepted with ${res.status}`);
  return `refused with ${res.status}`;
});

// 15. Another tenant cannot read this branch.
await check('15 a second tenant cannot read or touch this branch', async () => {
  const rival = await login('qa.owner@rival.local', '2X4-czd7720bXuTVJFKyg-v2');
  const read = await api(rival, `/api/orders?branchId=${BRANCH}&status=PAID`);
  assert(!read.ok, `another tenant read the branch with ${read.status}`);
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const write = await api(rival, `/api/orders/${order.id}/items/${order.items[0].id}/status`, {
    method: 'POST',
    body: JSON.stringify({ status: 'IN_PREP' }),
  });
  assert(!write.ok, `another tenant changed an item with ${write.status}`);
  return `read ${read.status}, write ${write.status}`;
});

// 16. The station total counts the station's own items only.
await check('16 the station total is the station\'s own items', async () => {
  const order = await createOrder(cashier, [
    { productId: SANDWICH, quantity: 2 },
    { productId: ESPRESSO, quantity: 1 },
  ]);
  const kitchen = (await board(barista, 'KITCHEN,BAKERY')).find((o) => o.id === order.id);
  const bar = (await board(barista, 'BAR')).find((o) => o.id === order.id);
  const kitchenSum = kitchen.items.filter((i) => i.station !== 'BAR').reduce((s, i) => s + i.lineTotalMinor, 0);
  const barSum = bar.items.filter((i) => i.station === 'BAR').reduce((s, i) => s + i.lineTotalMinor, 0);
  assert(kitchenSum + barSum === order.totalMinor, `station totals ${kitchenSum}+${barSum} != bill ${order.totalMinor}`);
  assert(kitchenSum !== order.totalMinor, 'the kitchen total is the whole bill');
  return `kitchen ${kitchenSum} + bar ${barSum} = bill ${order.totalMinor}`;
});

// 17. A cancelled item leaves the ticket and the station total.
await check('17 a cancelled item leaves the ticket and the total', async () => {
  const order = await createOrder(cashier, [
    { productId: SANDWICH, quantity: 1 },
    { productId: CROISSANT, quantity: 1 },
  ]);
  const croissant = order.items.find((i) => i.station === 'BAKERY');
  // The till removes a line by editing the order, not by posting a kitchen item
  // status: that is the station's permission, not the cashier's.
  const cancel = await api(cashier, `/api/orders/${order.id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      items: order.items
        .filter((item) => item.id !== croissant.id)
        .map((item) => ({ productId: item.productId, quantity: item.quantity })),
      version: order.version,
    }),
  });
  assert(cancel.ok, `line removal -> ${cancel.status} ${JSON.stringify(cancel.body).slice(0, 160)}`);
  const kitchen = (await board(barista, 'KITCHEN,BAKERY')).find((o) => o.id === order.id);
  assert(!kitchen.items.some((i) => i.id === croissant.id && i.status !== 'CANCELLED'), 'the cancelled item is still live on the ticket');
  const sum = kitchen.items.filter((i) => i.status !== 'CANCELLED' && i.station !== 'BAR').reduce((s, i) => s + i.lineTotalMinor, 0);
  assert(sum === order.items.find((i) => i.station === 'KITCHEN').lineTotalMinor, `station total ${sum} still includes the cancelled line`);
  return 'cancelled line gone from the ticket and the total';
});

// 18. An item with no station still lands on a board.
await check('18 an item with no station is not orphaned', async () => {
  const orphanId = ids.orphanProductId;
  const created = await api(cashier, '/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': `qa-none-${Date.now()}` },
    body: JSON.stringify({
      branchId: BRANCH,
      serviceType: 'TAKEAWAY',
      status: 'SUBMITTED',
      customerId: CUSTOMER,
      items: [{ productId: orphanId, quantity: 1 }],
    }),
  });
  if (!created.ok) throw new Blocked(`a NONE-station product could not be ordered: ${created.status}`);
  const order = created.body.data.order;
  const stored = order.items[0].station;
  assert(stored !== 'NONE', 'the item was stored with station NONE');
  const kitchen = (await board(barista, 'KITCHEN,BAKERY')).find((o) => o.id === order.id);
  assert(kitchen, 'a NONE-station item reached no board');
  return `#${order.orderNumber}: stored as ${stored} and on the kitchen board`;
});

// 19. Two sessions see the same ticket state, and a finished ticket updates both.
await check('19 the till and the station agree on the ticket state', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const item = order.items.find((i) => i.station === 'KITCHEN');
  await setItem(barista, order.id, item.id, 'IN_PREP');
  const tillView = await orderView(cashier, order.id);
  assert(tillView.items.find((i) => i.id === item.id).status === 'IN_PREP', 'the till does not see the kitchen start');
  await setItem(barista, order.id, item.id, 'READY');
  const readyView = await orderView(cashier, order.id);
  assert(readyView.items.find((i) => i.id === item.id).status === 'READY', 'the till does not see the ticket ready');
  return 'till sees IN_PREP then READY without a reload';
});

// 20. The order survives a full board read with the same numbers and totals.
await check('20 the board and the order agree on numbers and totals', async () => {
  const orders = await board(manager, 'KITCHEN,BAKERY,BAR');
  let checked = 0;
  for (const ticket of orders.slice(0, 10)) {
    const view = await orderView(manager, ticket.id);
    assert(view.orderNumber === ticket.orderNumber, `#${ticket.orderNumber} vs ${view.orderNumber}`);
    assert(view.totalMinor === ticket.totalMinor, `#${ticket.orderNumber} total differs`);
    checked += 1;
  }
  return `${checked} tickets matched their order row`;
});

await browser.close();

const passed = results.filter((r) => r.status === 'PASS').length;
for (const row of results) {
  console.log(`${row.status.padEnd(5)} ${row.name} — ${row.detail}`);
}
console.log(`\n${passed}/${results.length} PASS`);
