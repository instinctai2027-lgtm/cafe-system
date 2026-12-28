import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.TEST_DATABASE_URL });
await c.connect();
const { rows } = await c.query(`select count(*)::int n from orders`);
console.log('orders in test db', rows);
await c.end();
