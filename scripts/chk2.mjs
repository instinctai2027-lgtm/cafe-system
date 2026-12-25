import { Client } from 'pg';
const c = new Client({ connectionString: 'postgres://postgres@127.0.0.1:55432/cms_dev' });
await c.connect();
const t = await c.query("select count(*)::int n from drizzle.__drizzle_migrations").catch(e=>({rows:[{err:e.message}]}));
console.log('rows', JSON.stringify(t.rows));
const l = await c.query("select id, created_at from drizzle.__drizzle_migrations order by id desc limit 3").catch(e=>({rows:[{err:e.message}]}));
console.log(JSON.stringify(l.rows));
await c.end();
