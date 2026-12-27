const BASE = 'http://127.0.0.1:3100';
async function login(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }),
  });
  return /cms_session=([^;]+)/.exec(res.headers.get('set-cookie') ?? '')[1];
}
const manager = await login('manager.maadi@demo.local');
const waiter = await login('waiter.maadi@demo.local');

// Generate fresh audited activity so there are post-chain rows to verify.
const patch = await fetch(`${BASE}/api/branches/00000000-0000-4000-8000-000000000010`, {
  method: 'PATCH',
  headers: { 'content-type': 'application/json', cookie: `cms_session=${manager}` },
  body: JSON.stringify({ serviceChargeBp: 500 }),
});
console.log('branch patch:', patch.status);

const ok = await fetch(`${BASE}/api/audit/verify`, { headers: { cookie: `cms_session=${manager}` } });
console.log('manager verify:', ok.status, JSON.stringify(await ok.json()));

const forbidden = await fetch(`${BASE}/api/audit/verify`, { headers: { cookie: `cms_session=${waiter}` } });
console.log('waiter verify:', forbidden.status);
const anonymous = await fetch(`${BASE}/api/audit/verify`);
console.log('anonymous verify:', anonymous.status);
