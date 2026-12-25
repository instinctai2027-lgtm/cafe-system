import { Client } from 'pg';
for (const db of ['cms_dev','cms_test']) {
  const c = new Client({ connectionString: `postgres://postgres@127.0.0.1:55432/${db}` });
  await c.connect();
  await c.query("drop table if exists discount_code_redemptions cascade");
  await c.query("drop table if exists discount_codes cascade");
  await c.query("drop type if exists discount_code_mode cascade");
  console.log(db,'reset');
  await c.end();
}
