import { Client } from 'pg';
for (const db of ['cms_dev','cms_test']) {
  const c = new Client({ connectionString: `postgres://postgres@127.0.0.1:55432/${db}` });
  await c.connect();
  const r = await c.query("select table_name from information_schema.tables where table_schema='public' and table_name like 'discount_code%' order by 1");
  console.log(db, r.rows.map(x=>x.table_name));
  await c.end();
}
