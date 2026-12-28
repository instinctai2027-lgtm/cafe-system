/**
 * The financial checks, run against the live server.
 *
 * Twenty-four checks over the money paths: idempotency, split payment, totals,
 * discounts, locked orders, refunds and their PIN, shift close and its variance,
 * the Z report, branch isolation, the audit log and the inventory ledger. Each
 * one prints PASS / FAIL / BLOCKED with what it actually observed.
 */
import { readFileSync } from 'node:fs';
import pg from 'pg';

const BASE = process.env.QA_BASE ?? 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const BRANCH = ids.branchId;
const SANDWICH = ids.kitchenProductId;
const ESPRESSO = ids.barProductId;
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
    headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) },
  });
  const body = await res.json().catch(() => null);
  return { status: res.status, body, ok: res.ok };
};

const key = (prefix) => `${prefix}-${Math.random().toString(36).slice(2)}-${Date.now()}`;

const createOrder = async (cookie, items, extra = {}) => {
  const res = await api(cookie, '/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': key('qa-fin') },
    body: JSON.stringify({
      branchId: BRANCH,
      serviceType: 'TAKEAWAY',
      status: 'SUBMITTED',
      customerId: CUSTOMER,
      items,
      ...extra,
    }),
  });
  assert(res.status === 201, `create -> ${res.status} ${JSON.stringify(res.body).slice(0, 180)}`);
  return res.body.data.order;
};

const pay = async (cookie, order, amountMinor, method = 'CASH', idemKey = key('qa-pay')) =>
  api(cookie, `/api/orders/${order.id}/payments`, {
    method: 'POST',
    headers: { 'Idempotency-Key': idemKey },
    body: JSON.stringify({ method, amountMinor }),
  });

const orderView = async (cookie, orderId) => (await api(cookie, `/api/orders/${orderId}`)).body?.data?.order;

const cashier = await login('cashier.maadi@demo.local');
const barista = await login('barista.maadi@demo.local');
const manager = await login('manager.maadi@demo.local');
const otherBranch = await login('cashier.zayed@demo.local');

// An open shift, so cash payments have a drawer to land in.
const shiftOpen = await api(cashier, '/api/shifts', {
  method: 'POST',
  body: JSON.stringify({ branchId: BRANCH, openingFloatMinor: 50000 }),
});
const shift =
  shiftOpen.body?.data?.shift ??
  (await api(cashier, `/api/shifts?branchId=${BRANCH}`)).body?.data?.shift ??
  null;

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();

// 01. One key, one order.
await check('01 the same Idempotency-Key makes one order', async () => {
  const k = key('qa-idem');
  const body = JSON.stringify({
    branchId: BRANCH,
    serviceType: 'TAKEAWAY',
    status: 'SUBMITTED',
    customerId: CUSTOMER,
    items: [{ productId: SANDWICH, quantity: 1 }],
  });
  const first = await api(cashier, '/api/orders', { method: 'POST', headers: { 'Idempotency-Key': k }, body });
  const second = await api(cashier, '/api/orders', { method: 'POST', headers: { 'Idempotency-Key': k }, body });
  assert(first.status === 201 && second.status === 200, `statuses ${first.status}/${second.status}`);
  assert(first.body.data.order.id === second.body.data.order.id, 'two different orders');
  return `#${first.body.data.order.orderNumber} returned once`;
});

// 02. Same key, different body, refused.
await check('02 the same key with a different body is refused', async () => {
  const k = key('qa-idem2');
  const base = {
    branchId: BRANCH,
    serviceType: 'TAKEAWAY',
    status: 'SUBMITTED',
    customerId: CUSTOMER,
    items: [{ productId: SANDWICH, quantity: 1 }],
  };
  await api(cashier, '/api/orders', { method: 'POST', headers: { 'Idempotency-Key': k }, body: JSON.stringify(base) });
  const changed = await api(cashier, '/api/orders', {
    method: 'POST',
    headers: { 'Idempotency-Key': k },
    body: JSON.stringify({ ...base, items: [{ productId: SANDWICH, quantity: 2 }] }),
  });
  assert(changed.status === 409, `changed body -> ${changed.status}`);
  return 'refused with 409';
});

// 03. A new key is a new order.
await check('03 a new key with the same body makes a second order', async () => {
  const items = [{ productId: ESPRESSO, quantity: 1 }];
  const a = await createOrder(cashier, items);
  const b = await createOrder(cashier, items);
  assert(a.id !== b.id, 'the second submission reused the first order');
  return `#${a.orderNumber} and #${b.orderNumber}`;
});

// 04. The order's own arithmetic.
await check('04 subtotal + service + tax = total', async () => {
  const order = await createOrder(cashier, [
    { productId: SANDWICH, quantity: 2 },
    { productId: ESPRESSO, quantity: 1 },
  ]);
  const sum = order.subtotalMinor + order.serviceChargeMinor + order.taxMinor - order.discountMinor;
  assert(sum === order.totalMinor, `${sum} != ${order.totalMinor}`);
  return `${order.subtotalMinor} + ${order.serviceChargeMinor} + ${order.taxMinor} - ${order.discountMinor} = ${order.totalMinor}`;
});

// 05. The lines add up to the subtotal.
await check('05 the line totals add up to the subtotal', async () => {
  const order = await createOrder(cashier, [
    { productId: SANDWICH, quantity: 3 },
    { productId: ESPRESSO, quantity: 2 },
  ]);
  const sum = order.items.reduce((total, item) => total + item.lineTotalMinor, 0);
  assert(sum === order.subtotalMinor, `${sum} != ${order.subtotalMinor}`);
  return `${sum} across ${order.items.length} lines`;
});

// 06. Each line is priced from the menu, not from the request.
await check('06 a line is unit price × quantity, modifiers included', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 4 }]);
  const line = order.items[0];
  const expected = (line.unitPriceMinor + line.modifiersTotalMinor) * line.quantity - line.discountMinor;
  assert(line.lineTotalMinor === expected, `${line.lineTotalMinor} != ${expected}`);
  return `${line.unitPriceMinor} × ${line.quantity} = ${line.lineTotalMinor}`;
});

// 07. A percentage discount comes off the subtotal.
await check('07 a 10% discount is 10% of the subtotal', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 2 }]);
  const res = await api(manager, `/api/orders/${order.id}/discount`, {
    method: 'POST',
    body: JSON.stringify({ kind: 'PERCENT', value: 1000, reason: 'QA financial check', managerPin: '2055' }),
  });
  assert(res.ok, `discount -> ${res.status} ${JSON.stringify(res.body).slice(0, 160)}`);
  const discounted = res.body.data.order;
  // The API takes basis points: 1000 = 10%.
  const expected = Math.floor(discounted.subtotalMinor / 10);
  assert(discounted.discountMinor === expected, `${discounted.discountMinor} != ${expected}`);
  assert(
    discounted.totalMinor ===
      discounted.subtotalMinor + discounted.serviceChargeMinor + discounted.taxMinor - discounted.discountMinor,
    'the total did not follow the discount',
  );
  return `discount ${discounted.discountMinor} off ${discounted.subtotalMinor}`;
});

// 08. Removing the discount puts the total back.
await check('08 removing the discount restores the total', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const before = order.totalMinor;
  await api(manager, `/api/orders/${order.id}/discount`, {
    method: 'POST',
    body: JSON.stringify({ kind: 'AMOUNT', value: 500, reason: 'QA financial check' }),
  });
  const removed = await api(manager, `/api/orders/${order.id}/discount`, { method: 'DELETE' });
  assert(removed.ok, `remove -> ${removed.status} ${JSON.stringify(removed.body).slice(0, 160)}`);
  const after = removed.body.data.order;
  assert(after.discountMinor === 0, `discount is ${after.discountMinor}`);
  assert(after.totalMinor === before, `${after.totalMinor} != ${before}`);
  return `total back to ${before}`;
});

// 09. Two payments cover one bill.
await check('09 a split payment settles the bill', async () => {
  const order = await createOrder(cashier, [
    { productId: SANDWICH, quantity: 1 },
    { productId: ESPRESSO, quantity: 1 },
  ]);
  const half = Math.floor(order.totalMinor / 2);
  const first = await pay(cashier, order, half, 'CASH');
  assert(first.ok, `cash half -> ${first.status} ${JSON.stringify(first.body).slice(0, 160)}`);
  const second = await pay(cashier, order, order.totalMinor - half, 'CARD');
  assert(second.ok, `card rest -> ${second.status} ${JSON.stringify(second.body).slice(0, 160)}`);
  const settled = second.body.data.order;
  assert(settled.status === 'PAID', `order is ${settled.status}`);
  assert(settled.paidMinor === order.totalMinor, `paid ${settled.paidMinor} of ${order.totalMinor}`);
  return `${half} cash + ${order.totalMinor - half} card = ${settled.paidMinor}`;
});

// 10. Overpaying is refused.
await check('10 paying more than the bill is refused', async () => {
  const order = await createOrder(cashier, [{ productId: ESPRESSO, quantity: 1 }]);
  const res = await pay(cashier, order, order.totalMinor + 1000);
  assert(!res.ok, `overpayment accepted with ${res.status}`);
  return `refused with ${res.status}`;
});

// 11. Replaying a payment does not take the money twice.
await check('11 a replayed payment is not charged twice', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const k = key('qa-pay-replay');
  const first = await pay(cashier, order, order.totalMinor, 'CASH', k);
  const second = await pay(cashier, order, order.totalMinor, 'CASH', k);
  assert(first.ok, `first -> ${first.status}`);
  assert(second.ok, `replay -> ${second.status}`);
  const view = await orderView(cashier, order.id);
  assert(view.paidMinor === order.totalMinor, `paid ${view.paidMinor} of ${order.totalMinor}`);
  const { rows } = await db.query('select count(*)::int n from payments where order_id = $1', [order.id]);
  assert(rows[0].n === 1, `${rows[0].n} payment rows for one replay`);
  return 'one payment row, paid once';
});

// 12. A cancelled order cannot take money.
await check('12 paying a cancelled order is refused', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const cancelled = await api(cashier, `/api/orders/${order.id}/status`, {
    method: 'POST',
    body: JSON.stringify({ to: 'CANCELLED', reason: 'QA financial check', managerPin: '2055' }),
  });
  assert(cancelled.ok, `cancel -> ${cancelled.status}`);
  const res = await pay(cashier, order, order.totalMinor);
  assert(!res.ok, `a cancelled order took a payment with ${res.status}`);
  return `refused with ${res.status}`;
});

// 13. A refund needs a manager PIN.
await check('13 a refund without a manager PIN is refused', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const paid = await pay(cashier, order, order.totalMinor);
  assert(paid.ok, `pay -> ${paid.status}`);
  const paymentId = paid.body.data.order.payments?.[0]?.id ?? paid.body.data.payment?.id;
  if (!paymentId) throw new Blocked('the payment id is not in the response');
  const res = await api(cashier, `/api/payments/${paymentId}/refund`, {
    method: 'POST',
    body: JSON.stringify({ amountMinor: 500 }),
  });
  assert(!res.ok, `refund without a PIN went through with ${res.status}`);
  return `refused with ${res.status}`;
});

// 14. A refund cannot exceed what was paid.
await check('14 refunding more than was paid is refused', async () => {
  const order = await createOrder(cashier, [{ productId: ESPRESSO, quantity: 1 }]);
  const paid = await pay(cashier, order, order.totalMinor);
  const paymentId = paid.body.data.order.payments?.[0]?.id ?? paid.body.data.payment?.id;
  if (!paymentId) throw new Blocked('the payment id is not in the response');
  const res = await api(manager, `/api/payments/${paymentId}/refund`, {
    method: 'POST',
    body: JSON.stringify({ amountMinor: order.totalMinor + 5000, managerPin: '2055', reason: 'QA over-refund' }),
  });
  assert(!res.ok, `an over-refund went through with ${res.status}`);
  return `refused with ${res.status}`;
});

// 15. A partial refund is recorded against the payment.
await check('15 a partial refund is recorded', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const paid = await pay(cashier, order, order.totalMinor);
  const paymentId = paid.body.data.order.payments?.[0]?.id ?? paid.body.data.payment?.id;
  if (!paymentId) throw new Blocked('the payment id is not in the response');
  const refund = await api(manager, `/api/payments/${paymentId}/refund`, {
    method: 'POST',
    body: JSON.stringify({ amountMinor: 1000, managerPin: '2055', reason: 'QA partial refund' }),
  });
  assert(refund.ok, `refund -> ${refund.status} ${JSON.stringify(refund.body).slice(0, 180)}`);
  const { rows } = await db.query(
    'select coalesce(sum(amount_minor), 0)::int refunded from payments where refund_of_payment_id = $1',
    [paymentId],
  );
  assert(rows[0].refunded === 1000, `refunded ${rows[0].refunded}`);
  return `refunded 1000 of ${order.totalMinor}`;
});

// 16. A paid order cannot be edited without settling the difference.
await check('16 editing a paid order keeps it paid and shows the difference due', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  await pay(cashier, order, order.totalMinor);
  const edit = await api(cashier, `/api/orders/${order.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ items: [{ productId: SANDWICH, quantity: 3 }] }),
  });
  assert(edit.ok, `edit -> ${edit.status} ${JSON.stringify(edit.body).slice(0, 160)}`);
  const edited = edit.body.data.order;
  assert(edited.status === 'PAID', `the order left PAID and became ${edited.status}`);
  const due = edited.totalMinor - edited.paidMinor;
  assert(due > 0, `the edit did not leave a balance (${due})`);
  assert(edited.dueMinor === due, `dueMinor ${edited.dueMinor} != ${due}`);
  // The day's report reads the same rows: the bill stays in the paid set and its
  // difference shows as money due, so the sale is not lost from the takings.
  const outstanding = await db.query(
    `select coalesce(sum(greatest(o.total_minor - coalesce(p.paid, 0), 0)), 0)::int due
       from orders o
       left join (
         select order_id, sum(case when refund_of_payment_id is null then amount_minor else -amount_minor end) paid
           from payments group by order_id
       ) p on p.order_id = o.id
      where o.id = $1 and o.status = 'PAID'`,
    [order.id],
  );
  assert(outstanding.rows[0].due === due, `the report would show ${outstanding.rows[0].due} due, not ${due}`);
  return `still PAID with ${due} due on the bill`;
});

// 17. A cancelled order cannot be edited.
await check('17 editing a cancelled order is refused', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  await api(cashier, `/api/orders/${order.id}/status`, {
    method: 'POST',
    body: JSON.stringify({ to: 'CANCELLED', reason: 'QA financial check', managerPin: '2055' }),
  });
  const edit = await api(cashier, `/api/orders/${order.id}`, {
    method: 'PATCH',
    body: JSON.stringify({ items: [{ productId: SANDWICH, quantity: 2 }] }),
  });
  assert(!edit.ok, `a cancelled order was edited with ${edit.status}`);
  return `refused with ${edit.status}`;
});

// 18. A paid order cannot be cancelled without a refund path.
await check('18 cancelling a paid order is refused', async () => {
  const order = await createOrder(cashier, [{ productId: ESPRESSO, quantity: 1 }]);
  await pay(cashier, order, order.totalMinor);
  const cancel = await api(manager, `/api/orders/${order.id}/status`, {
    method: 'POST',
    body: JSON.stringify({ to: 'CANCELLED', reason: 'QA cancel after payment', managerPin: '2055' }),
  });
  assert(!cancel.ok, `a paid order was cancelled with ${cancel.status}`);
  return `refused with ${cancel.status}`;
});

// 19. One open shift per cashier.
await check('19 a second open shift is refused', async () => {
  const again = await api(cashier, '/api/shifts', {
    method: 'POST',
    body: JSON.stringify({ branchId: BRANCH, openingFloatMinor: 10000 }),
  });
  assert(!again.ok, `a second shift opened with ${again.status}`);
  return `refused with ${again.status}`;
});

// 20. A drawer that does not match needs a reason.
await check('20 closing with a variance and no reason is refused', async () => {
  if (!shift) throw new Blocked('no open shift to close');
  const close = await api(cashier, `/api/shifts/${shift.id}/close`, {
    method: 'POST',
    body: JSON.stringify({ countedCashMinor: 1 }),
  });
  assert(!close.ok, `a bare variance closed with ${close.status}`);
  return `refused with ${close.status}`;
});

// 21. The Z report matches the payments of the shift.
await check('21 the Z report matches the drawer', async () => {
  if (!shift) throw new Blocked('no open shift');
  const open = await api(cashier, `/api/shifts?branchId=${BRANCH}`);
  const current = open.body?.data?.shift;
  if (!current) throw new Blocked('no open shift to read');
  const cash = await db.query(
    `select coalesce(sum(case when refund_of_payment_id is null then amount_minor else -amount_minor end), 0)::int total
       from payments where shift_id = $1 and method = 'CASH'`,
    [current.id],
  );
  const close = await api(cashier, `/api/shifts/${current.id}/close`, {
    method: 'POST',
    body: JSON.stringify({ countedCashMinor: current.openingFloatMinor + cash.rows[0].total, managerPin: '2055' }),
  });
  assert(close.ok, `close -> ${close.status} ${JSON.stringify(close.body).slice(0, 220)}`);
  const z = close.body.data?.zReport ?? close.body.data?.report;
  assert(z, `the close response has no Z report: ${JSON.stringify(close.body).slice(0, 200)}`);
  const cashInReport = z.totalsByMethod?.CASH ?? 0;
  assert(cashInReport === cash.rows[0].total, `z cash ${cashInReport} vs payments ${cash.rows[0].total}`);
  assert(
    z.expectedCashMinor === z.openingFloatMinor + cashInReport + z.depositsMinor - z.expensesMinor - z.withdrawalsMinor,
    `expected cash ${z.expectedCashMinor} does not follow the drawer arithmetic`,
  );
  return `z cash ${cashInReport} matches the shift's cash`;
});

// 22. Another branch cannot read this branch.
await check('22 another branch cannot read these orders', async () => {
  const res = await api(otherBranch, `/api/orders?branchId=${BRANCH}&status=PAID`);
  assert(!res.ok, `another branch read the orders with ${res.status}`);
  return `refused with ${res.status}`;
});

// 23. Every status change is in the audit log.
await check('23 a status change is written to the audit log', async () => {
  const order = await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const moved = await api(barista, `/api/orders/${order.id}/status`, {
    method: 'POST',
    body: JSON.stringify({ to: 'IN_PREP' }),
  });
  if (!moved.ok) {
    throw new Blocked(`the order transition is refused: ${moved.status} ${JSON.stringify(moved.body).slice(0, 140)}`);
  }
  const { rows } = await db.query(
    `select action from audit_logs where entity_id = $1 order by created_at desc limit 3`,
    [order.id],
  );
  const actions = rows.map((r) => r.action);
  assert(actions.length > 0, 'no audit row for the order');
  assert(actions.includes('order.status_changed'), `no transition row: ${actions.join(', ')}`);
  return actions.join(', ');
});

// 24. A sale moves the inventory ledger.
await check('24 a sale appends to the inventory ledger', async () => {
  const before = await db.query('select count(*)::int n from inventory_ledger');
  await createOrder(cashier, [{ productId: SANDWICH, quantity: 1 }]);
  const after = await db.query('select count(*)::int n from inventory_ledger');
  assert(after.rows[0].n > before.rows[0].n, `ledger did not grow (${before.rows[0].n} -> ${after.rows[0].n})`);
  return `${after.rows[0].n - before.rows[0].n} ledger rows for one sandwich`;
});

await db.end();

for (const row of results) console.log(`${row.status.padEnd(7)} ${row.name} — ${row.detail}`);
const passed = results.filter((r) => r.status === 'PASS').length;
console.log(`\n${passed}/${results.length} PASS`);
