import { Client } from 'pg';

const c = new Client({ connectionString: process.env.DATABASE_URL });
await c.connect();
const r = await c.query(`select p.id, p.name_ar, p.name, g.id as group_id, g.name as group_name, count(m.id)::int as options
  from products p
  join product_modifier_groups pmg on pmg.product_id = p.id
  join modifier_groups g on g.id = pmg.group_id
  left join modifiers m on m.group_id = g.id
  where p.is_active
  group by p.id, p.name_ar, p.name, g.id, g.name
  order by options desc
  limit 6`);
for (const row of r.rows) console.log(JSON.stringify(row));
const opts = await c.query(`select m.id, m.name_ar, m.name, m.price_delta_minor, m.group_id from modifiers m where m.group_id = $1 order by m.sort_order limit 5`, [r.rows[0]?.group_id]);
for (const row of opts.rows) console.log('option', JSON.stringify(row));
await c.end();
