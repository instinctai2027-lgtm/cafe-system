import { readFileSync } from 'node:fs';

const BASE = 'http://localhost:3100';
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
const login = async (email) => {
  const res = await fetch(`${BASE}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: 'CafeDemo12345' }) });
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
};
const call = async (cookie, path, init = {}) => {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) } });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* html */ }
  return { status: res.status, body };
};
const raise = (cookie) => call(cookie, '/api/manager-calls', { method: 'POST', body: JSON.stringify({ branchId: ids.branchId }) });
const withdraw = (cookie, callId) => call(cookie, '/api/manager-calls', { method: 'PATCH', body: JSON.stringify({ callId }) });

const cashier = await login('cashier.maadi@demo.local');
const manager = await login('manager.maadi@demo.local');

// Clear whatever earlier runs left open.
const open = await call(cashier, `/api/manager-calls?branch=${ids.branchId}`);
for (const entry of open.body?.data?.calls ?? []) {
  if (entry.status === 'OPEN') await withdraw(cashier, entry.id);
}

// Three taps in a row while the call is still waiting.
const [a, b, c] = [await raise(cashier), await raise(cashier), await raise(cashier)];
console.log('three taps:', a.status, b.status, c.status, '| already flags:', a.body?.data?.already, b.body?.data?.already, c.body?.data?.already);
console.log('same call id:', a.body?.data?.call?.id === b.body?.data?.call?.id && b.body?.data?.call?.id === c.body?.data?.call?.id);

const afterTaps = await call(manager, `/api/manager-calls?branch=${ids.branchId}`);
const openNow = (afterTaps.body?.data?.calls ?? []).filter((entry) => entry.status === 'OPEN');
console.log('cards on the manager board:', openNow.length);

// Withdraw, then raise again straight away: no waiting.
const withdrawn = await withdraw(cashier, a.body.data.call.id);
const again = await raise(cashier);
console.log('withdraw:', withdrawn.status, '| immediate new call:', again.status, '| already:', again.body?.data?.already, '| new id:', again.body?.data?.call?.id !== a.body?.data?.call?.id);

// The manager receives it, and the next call is still immediate.
const received = await withdraw(manager, again.body.data.call.id);
const third = await raise(cashier);
console.log('manager received:', received.status, '| next call right away:', third.status, '| already:', third.body?.data?.already);
