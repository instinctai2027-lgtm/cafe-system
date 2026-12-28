import { readFileSync } from 'node:fs';

const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));

const login = async (email) => {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'CafeDemo12345' }) });
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
};

const sessions = await Promise.all([
  login('cashier.maadi@demo.local'),
  login('waiter.maadi@demo.local'),
  login('manager.maadi@demo.local'),
]);

const N = 20;
const started = Date.now();
const results = await Promise.all(
  Array.from({ length: N }, (_, index) => {
    const cookie = sessions[index % sessions.length];
    return fetch(`${BASE}/api/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'Idempotency-Key': `qa-load-${Date.now()}-${index}` },
      body: JSON.stringify({
        branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
        source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
        items: [
          { productId: ids.kitchenProductId, quantity: 1, modifierIds: [] },
          { productId: ids.barProductId, quantity: 2, modifierIds: [] },
        ],
      }),
    }).then(async (res) => ({ status: res.status, body: await res.json() }));
  }),
);
const elapsed = Date.now() - started;

const created = results.filter((r) => r.status === 201).map((r) => r.body.data.order);
const failures = results.filter((r) => r.status !== 201);
const numbers = created.map((order) => order.orderNumber);
const unique = new Set(numbers);
console.log(`${N} orders in ${elapsed}ms | created ${created.length} | failed ${failures.length} | unique numbers ${unique.size}`);
if (failures.length) console.log('failures:', JSON.stringify(failures.slice(0, 3).map((f) => ({ status: f.status, code: f.body?.error?.code }))));
console.log('numbers:', numbers.sort((a, b) => a - b).join(','));
const totals = new Set(created.map((order) => order.totalMinor));
console.log('totals seen:', [...totals].join(','), '| expected one value:', [...totals].length === 1);

// A duplicate of one of them, sent at the same moment as another: one order only.
const key = `qa-load-dup-${Date.now()}`;
const body = JSON.stringify({
  branchId: ids.branchId, tableId: ids.tableId, customerId: ids.customerId,
  source: 'POS', serviceType: 'DINE_IN', status: 'SUBMITTED',
  items: [{ productId: ids.barProductId, quantity: 1, modifierIds: [] }],
});
const [a, b] = await Promise.all([0, 1].map(() => fetch(`${BASE}/api/orders`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', cookie: sessions[0], 'Idempotency-Key': key },
  body,
}).then(async (res) => ({ status: res.status, body: await res.json() }))));
const sameOrder = a.body?.data?.order?.id && a.body.data.order.id === b.body?.data?.order?.id;
console.log('simultaneous duplicate:', a.status, b.status, '| same order:', Boolean(sameOrder));
