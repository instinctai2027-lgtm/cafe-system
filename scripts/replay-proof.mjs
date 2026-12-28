const BASE = 'http://127.0.0.1:3100';
const res = await fetch(`${BASE}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'waiter.maadi@demo.local', password: (process.env.SEED_PASSWORD ?? '') }),
});
const token = /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];
const headers = { 'content-type': 'application/json', cookie: `cms_session=${token}` };

// A payload the server will accept: one Espresso with its default modifier.
const payload = {
  branchId: '00000000-0000-4000-8000-000000000010',
  source: 'WAITER',
  serviceType: 'TAKEAWAY',
  status: 'SUBMITTED',
  items: [{ productId: '00000000-0000-4000-8000-000000000200', quantity: 1, modifierIds: ['00000000-0000-4000-8000-000000000402'] }],
};
const key = `replay-proof-${Date.now()}`;
const first = await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: JSON.stringify(payload) });
const firstBody = await first.json();
console.log('first attempt:', first.status, 'order', firstBody?.data?.order?.orderNumber, 'replayed', firstBody?.data?.replayed);
const second = await fetch(`${BASE}/api/orders`, { method: 'POST', headers: { ...headers, 'idempotency-key': key }, body: JSON.stringify(payload) });
const secondBody = await second.json();
console.log('retry after lost response:', second.status, 'order', secondBody?.data?.order?.orderNumber, 'replayed', secondBody?.data?.replayed);
console.log('KEY', key);
