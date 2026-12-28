const BASE = 'http://127.0.0.1:3100';
const BRANCH = '00000000-0000-4000-8000-000000000010';
const login = async (email) => {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Demo1234!' }),
  });
  return (r.headers.getSetCookie?.() ?? []).map((c) => c.split(';')[0]).join('; ');
};
const waiter = await login('waiter.maadi@demo.local');
const res = await fetch(`${BASE}/api/orders?branchId=${BRANCH}&readyToDeliver=1`, { headers: { cookie: waiter } });
const body = await res.json();
const orders = body?.data?.orders ?? [];
console.log('readyToDeliver status', res.status, 'count', orders.length);
for (const o of orders) {
  console.log(` #${o.orderNumber} status=${o.status} items=${o.items.map((i) => `${i.quantity}x${i.productName}:${i.status}`).join(', ')}`);
}
if (orders[0]) {
  const deliver = await fetch(`${BASE}/api/orders/${orders[0].id}/status`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: waiter },
    body: JSON.stringify({ to: 'SERVED' }),
  });
  const out = await deliver.json();
  console.log('waiter handover', deliver.status, out?.data?.order?.status ?? JSON.stringify(out).slice(0, 200));
  const after = await fetch(`${BASE}/api/orders?branchId=${BRANCH}&readyToDeliver=1`, { headers: { cookie: waiter } });
  const afterBody = await after.json();
  console.log('after handover count', (afterBody?.data?.orders ?? []).length);
}
