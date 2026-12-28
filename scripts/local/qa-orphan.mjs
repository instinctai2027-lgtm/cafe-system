import { Client } from 'pg';
import { writeFileSync, readFileSync } from 'node:fs';
const c = new Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const base = await c.query(`select tenant_id, category_id from products where station = 'KITCHEN' limit 1`);
const name = `QA Orphan ${Date.now()}`;
const ins = await c.query(
  `insert into products (tenant_id, category_id, name, sku, base_price_minor, station, is_active) values ($1,$2,$3,$4,7000,'NONE',true) returning id`,
  [base.rows[0].tenant_id, base.rows[0].category_id, name, `QA-ORPH-${Date.now()}`],
);
const ids = JSON.parse(readFileSync('/tmp/qa-ids.json', 'utf8'));
ids.orphanProductId = ins.rows[0].id;
ids.orphanProductName = name;
writeFileSync('/tmp/qa-ids.json', JSON.stringify(ids, null, 2));
console.log('orphan', ins.rows[0].id, name);
await c.end();
