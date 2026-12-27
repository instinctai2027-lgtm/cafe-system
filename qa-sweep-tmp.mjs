import { writeFileSync } from 'node:fs';
const BASE = 'http://127.0.0.1:3000';
const users = [
  ['manager.zayed@demo.local', 'manager-zayed'],
  ['cashier.zayed@demo.local', 'cashier-zayed'],
  ['waiter.maadi@demo.local', 'waiter-maadi'],
  ['barista.maadi@demo.local', 'barista-maadi'],
  ['manager.maadi@demo.local', 'manager-maadi'],
  ['admin@platform.local', 'platform-admin'],
];
const routes = [
  '/', '/waiter', '/kitchen', '/cashier', '/admin', '/admin/dashboard', '/admin/orders', '/admin/shifts',
  '/admin/refunds', '/admin/inventory', '/admin/recipes', '/admin/stocktake', '/admin/waste',
  '/admin/expenses', '/admin/alerts', '/admin/menu', '/admin/people', '/admin/branches', '/admin/audit',
  '/admin/messaging', '/admin/public-link', '/admin/screens', '/admin/discount-codes', '/reports',
  '/account/password', '/shop', '/display', '/print/tables',
];
const results = [];
for (const [email, label] of users) {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: 'Demo#Pass1' }),
  });
  const cookie = /cms_session=([^;]+)/.exec(login.headers.get('set-cookie') ?? '')?.[1];
  results.push({ user: label, route: 'LOGIN', status: login.status, cookie: Boolean(cookie), note: (await login.text()).slice(0, 160) });
  if (!cookie) continue;
  for (const route of routes) {
    const started = Date.now();
    const res = await fetch(`${BASE}${route}`, { headers: { cookie: `cms_session=${cookie}` }, redirect: 'manual' });
    const html = await res.text();
    const problems = [];
    if (res.status >= 500) problems.push('server-error');
    if (/Application error|Internal Server Error|حدث خطأ|Unhandled Runtime Error/i.test(html)) problems.push('error-page');
    results.push({
      user: label,
      route,
      status: res.status,
      location: res.headers.get('location') ?? undefined,
      bytes: html.length,
      ms: Date.now() - started,
      problems: problems.length ? problems.join(',') : undefined,
    });
  }
}
writeFileSync('/tmp/qa-sweep.json', JSON.stringify(results, null, 1));
const bad = results.filter((r) => r.route !== 'LOGIN' && (r.status >= 500 || r.problems));
const redirects = results.filter((r) => r.route !== 'LOGIN' && (r.status === 307 || r.status === 302));
console.log('total checks', results.length, 'errors', bad.length, 'redirects', redirects.length);
console.log('LOGINS:', results.filter((r) => r.route === 'LOGIN').map((r) => `${r.user}=${r.status}${r.cookie ? '' : '(no cookie)'}`).join(' '));
for (const r of bad) console.log('ERR', r.user, r.route, r.status, r.problems ?? '');
const byRoute = {};
for (const r of redirects) { byRoute[r.route] = byRoute[r.route] ?? {}; byRoute[r.route][r.user] = r.location; }
console.log('REDIRECTS:', JSON.stringify(byRoute, null, 1).slice(0, 2500));
