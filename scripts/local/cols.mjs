import pg from 'pg';
const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
for (const t of ['products','modifier_groups','modifiers','order_items','product_modifier_groups']) {
  const { rows } = await c.query(`select column_name, data_type from information_schema.columns where table_name=$1 order by ordinal_position`, [t]);
  console.log('==', t, rows.map(r=>r.column_name).join(', '));
}
await c.end();
