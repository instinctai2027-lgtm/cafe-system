import { Client } from 'pg';
import { writeFileSync } from 'node:fs';
const c = new Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const p = await c.query(`select id, name_ar, name, station from products where station in ('KITCHEN','BAR') and is_active order by station, name limit 40`);
const kitchen = p.rows.find((r) => r.station === 'KITCHEN');
const bar = p.rows.find((r) => r.station === 'BAR');
const t = await c.query(`select id from tables where branch_id = '00000000-0000-4000-8000-000000000010' and is_active limit 1`);
writeFileSync('/tmp/qa-ids.json', JSON.stringify({
  branchId: '00000000-0000-4000-8000-000000000010',
  tableId: t.rows[0]?.id ?? null,
  kitchenProductId: kitchen?.id, kitchenProductName: kitchen?.name_ar || kitchen?.name,
  barProductId: bar?.id, barProductName: bar?.name_ar || bar?.name,
}, null, 2));
console.log(JSON.stringify(p.rows.slice(0, 8)), kitchen?.name, bar?.name);
await c.end();
