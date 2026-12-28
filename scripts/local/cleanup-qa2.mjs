import pg from 'pg';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const cats = await db.query(`select id, name from categories where name like 'قسم %' or name like 'QA%'`);
console.log('QA sections:', cats.rows.map((r) => r.name));
for (const cat of cats.rows) {
  const del = await db.query(`delete from products where category_id = $1 returning name`, [cat.id]);
  if (del.rowCount) console.log('  removed products in', cat.name, del.rows.map((r) => r.name));
  await db.query(`delete from categories where id = $1`, [cat.id]);
}
console.log('sections left:', (await db.query(`select count(*)::int n from categories where name like 'قسم %' or name like 'QA%'`)).rows[0].n);
await db.end();
