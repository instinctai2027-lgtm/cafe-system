import { Client } from 'pg';
const c = new Client({ connectionString: 'postgres://postgres@127.0.0.1:55432/cms_dev' });
await c.connect();
const m = await c.query("select max(created_at)::text mx, count(*)::int n from drizzle.__drizzle_migrations");
console.log(JSON.stringify(m.rows));
await c.end();
