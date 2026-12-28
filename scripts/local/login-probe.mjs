const BASE = 'http://localhost:3000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'CafeDemo12345';
for (const email of ['owner@demo.local', 'manager.maadi@demo.local', 'cashier.maadi@demo.local', 'waiter.maadi@demo.local', 'barista.maadi@demo.local']) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const body = (await res.text()).slice(0, 200);
  const cookie = res.headers.get('set-cookie')?.split(';')[0] ?? '';
  console.log(email, '->', res.status, body, cookie ? '(cookie set)' : '(no cookie)');
}
const page = await fetch(`${BASE}/login`);
console.log('GET /login ->', page.status);
