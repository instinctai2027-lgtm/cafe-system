import { Client } from 'pg';
const c = new Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const r = await c.query(`select id, name, tax_rate_bp, service_charge_bp from branches order by name`);
for (const row of r.rows) console.log(JSON.stringify(row));
await c.end();
