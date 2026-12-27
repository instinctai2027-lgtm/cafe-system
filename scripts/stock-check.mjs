const BASE = 'http://127.0.0.1:3100';
const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'manager.maadi@demo.local', password: (process.env.SEED_PASSWORD ?? '') }) });
const token = /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];
const r = await fetch(`${BASE}/api/reports/export?branch=00000000-0000-4000-8000-000000000010&days=14&table=stock`, { headers: { cookie: `cms_session=${token}` } });
console.log('stock csv:', r.status, (await r.text()).split('\r\n').slice(0, 4));
