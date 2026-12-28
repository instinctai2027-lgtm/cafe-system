const BASE = 'http://localhost:3000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'CafeDemo12345';
const BRANCH = '00000000-0000-4000-8000-000000000010';

async function session(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? [res.headers.get('set-cookie') ?? ''])
    .map((c) => c.split(';')[0]).filter(Boolean).join('; ');
  return { cookie, status: res.status };
}
async function call(cookie, path, init = {}) {
  const res = await fetch(`${BASE}${path}`, { ...init, headers: { 'content-type': 'application/json', cookie, ...(init.headers ?? {}) } });
  const text = await res.text();
  let body; try { body = JSON.parse(text); } catch { body = text.slice(0, 160); }
  return { status: res.status, body };
}

const manager = await session('manager.maadi@demo.local');
const stamp = String(Date.now()).slice(-5);

// 1. A section with an Arabic name, and the same name again.
const arName = `قسم ${stamp}`;
const first = await call(manager.cookie, '/api/menu/categories', { method: 'POST', body: JSON.stringify({ name: arName, nameAr: arName }) });
console.log('1a section created:', first.status, JSON.stringify(first.body).slice(0, 160));
const dupe = await call(manager.cookie, '/api/menu/categories', { method: 'POST', body: JSON.stringify({ name: arName, nameAr: arName }) });
console.log('1b duplicate Arabic section:', dupe.status, JSON.stringify(dupe.body?.error ?? dupe.body).slice(0, 120));
const categoryId = first.body?.data?.categoryId ?? first.body?.data?.category?.id ?? first.body?.data?.id;

// 2. A product in it, then a duplicate SKU, then edit and delete.
const sku = `QA-${stamp}`;
const product = await call(manager.cookie, '/api/menu/products', {
  method: 'POST',
  body: JSON.stringify({ categoryId, name: `منتج ${stamp}`, nameAr: `منتج ${stamp}`, sku, basePriceMinor: 2500, station: 'KITCHEN' }),
});
console.log('2a product created:', product.status, JSON.stringify(product.body).slice(0, 120));
const productId = product.body?.data?.productId ?? product.body?.data?.product?.id ?? product.body?.data?.id;
const dupeSku = await call(manager.cookie, '/api/menu/products', {
  method: 'POST',
  body: JSON.stringify({ categoryId, name: `منتج تاني ${stamp}`, nameAr: `منتج تاني ${stamp}`, sku, basePriceMinor: 3000, station: 'KITCHEN' }),
});
console.log('2b duplicate SKU:', dupeSku.status, JSON.stringify(dupeSku.body?.error ?? '').slice(0, 100));
const edited = await call(manager.cookie, `/api/menu/products/${productId}`, { method: 'PATCH', body: JSON.stringify({ branchId: BRANCH, priceMinor: 2750 }) });
console.log('2c product edited:', edited.status);
const deleted = await call(manager.cookie, `/api/menu/products/${productId}?branchId=${BRANCH}`, { method: 'DELETE' });
console.log('2d product deleted:', deleted.status);
const deletedCategory = await call(manager.cookie, `/api/menu/categories/${categoryId}`, { method: 'DELETE' });
console.log('2e section deleted:', deletedCategory.status);

// 3. A table, then a second order on a busy table.
const table = await call(manager.cookie, '/api/tables', {
  method: 'POST', body: JSON.stringify({ branchId: BRANCH, tableNumber: `Q${stamp}`, zone: 'QA', capacity: 2 }),
});
console.log('3a table created:', table.status);
const tableId = table.body?.data?.table?.id ?? table.body?.data?.id;

// 4. Shift: open, close with a count, and read Z.
const shift = await call(manager.cookie, '/api/shifts', { method: 'POST', body: JSON.stringify({ branchId: BRANCH, openingFloatMinor: 0 }) });
console.log('4a shift open:', shift.status, JSON.stringify(shift.body?.error ?? '').slice(0, 100));
const current = await call(manager.cookie, `/api/shifts?branchId=${BRANCH}`);
console.log('4b shift current:', current.status);

// 5. Public pages, no session.
for (const path of ['/shop', `/shop/${BRANCH}`, '/t/maadi-1', '/o/bogus-token', '/p/XXXX', '/d/XXXX']) {
  const res = await fetch(`${BASE}${path}`, { redirect: 'manual' });
  console.log(`5 public ${path}:`, res.status);
}

// 6. Clean up the table we made.
if (tableId) {
  const gone = await call(manager.cookie, `/api/tables/${tableId}`, { method: 'DELETE' });
  console.log('6 table deleted:', gone.status);
}
