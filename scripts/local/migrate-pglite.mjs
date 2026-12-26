import { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv } from './env.mjs';

/**
 * Applies the migrations to the embedded database.
 *
 * Drizzle's migrator sends a whole file as one prepared statement, and Postgres
 * refuses several commands in one of those. A migration here creates a function
 * and a trigger, so the file is split on its own `--> statement-breakpoint`
 * markers and each statement is run on its own. The bookkeeping table is the one
 * the migrator uses, so a database started by either tool stays consistent.
 */
loadEnv();
const dataDir = resolve(process.cwd(), process.env.PGLITE_DIR ?? 'data/pgdata');
if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

const journal = JSON.parse(readFileSync(resolve('drizzle/meta/_journal.json'), 'utf8'));
const client = new PGlite(dataDir);
try {
  await client.exec('create schema if not exists drizzle');
  await client.exec(`create table if not exists drizzle.__drizzle_migrations (
    id serial primary key,
    hash text not null,
    created_at bigint
  )`);
  const applied = await client.query('select hash from drizzle.__drizzle_migrations');
  const done = new Set(applied.rows.map((row) => row.hash));

  let count = 0;
  for (const entry of journal.entries) {
    const file = resolve('drizzle', `${entry.tag}.sql`);
    if (!existsSync(file)) continue;
    const sql = readFileSync(file, 'utf8');
    const hash = createHash('sha256').update(sql).digest('hex');
    if (done.has(hash)) continue;

    for (const statement of sql.split('--> statement-breakpoint').map((part) => part.trim()).filter(Boolean)) {
      await client.exec(statement);
    }
    await client.query('insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)', [
      hash,
      entry.when,
    ]);
    count += 1;
  }
  console.log(`migrations applied: ${count} new, ${journal.entries.length} in the folder, database at ${dataDir}`);
} finally {
  await client.close();
}
