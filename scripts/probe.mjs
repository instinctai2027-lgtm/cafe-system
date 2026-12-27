const BASE = 'http://127.0.0.1:3100';
const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'waiter.maadi@demo.local', password: (process.env.SEED_PASSWORD ?? '') }) });
const token = /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')[1];
const menu = await fetch(`${BASE}/api/menu?branchId=00000000-0000-4000-8000-000000000010`, { headers: { cookie: `cms_session=${token}` } });
const m = await menu.json();
const p = m.data.categories.flatMap((c) => c.products).find((x) => x.sku === 'FW-01');
console.log('product', p.id, JSON.stringify((p.modifierGroups ?? []).map((g) => ({ name: g.name, required: g.isRequired, opts: g.modifiers.map((x) => x.id) }))));
const res = await fetch(`${BASE}/api/orders`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID(), cookie: `cms_session=${token}` },
  body: JSON.stringify({ branchId: '00000000-0000-4000-8000-000000000010', source: 'WAITER', serviceType: 'TAKEAWAY', status: 'SUBMITTED', items: [{ productId: p.id, quantity: 2, modifierIds: [] }] }),
});
console.log('create', res.status, JSON.stringify(await res.json()).slice(0, 400));
