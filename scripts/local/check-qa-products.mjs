import pg from 'pg';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { rows } = await db.query(`select name, base_price_minor, created_at from products where name like 'QA UI%' order by created_at desc limit 5`);
console.log('QA UI products:', JSON.stringify(rows));
const { rows: cats } = await db.query(`select name from categories where name like 'قسم %' or name like 'QA%' limit 10`);
console.log('leftover test sections:', JSON.stringify(cats));
await db.end();
