const BASE = process.env.BASE ?? 'https://cafe-system-gold.vercel.app';
async function login(email) {
  const r = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: (process.env.SEED_PASSWORD ?? '') }) });
  return /cms_session=([^;]+)/.exec(r.headers.get('set-cookie') ?? '')?.[1];
}
const session = await login('manager.maadi@demo.local');

async function time(url, cookie) {
  const started = performance.now();
  const res = await fetch(url, { headers: cookie ? { cookie: `cms_session=${cookie}` } : {}, redirect: 'manual' });
  const firstByte = performance.now();
  const body = await res.text();
  const done = performance.now();
  return { status: res.status, ttfb: Math.round(firstByte - started), total: Math.round(done - started), bytes: body.length };
}

const routes = ['/login', '/waiter', '/cashier', '/reports'];
const out = {};
for (const route of routes) {
  const samples = [];
  for (let i = 0; i < 4; i += 1) samples.push(await time(`${BASE}${route}`, session));
  const ttfb = samples.map((s) => s.ttfb).sort((a, b) => a - b);
  out[route] = { status: samples[0].status, ttfb: ttfb, median: ttfb[Math.floor(ttfb.length / 2)], bytes: samples[0].bytes };
}
console.log(JSON.stringify(out, null, 1));
