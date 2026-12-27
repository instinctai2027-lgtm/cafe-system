import { PGlite } from '@electric-sql/pglite';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Creates the embedded database if it is not there, then brings it up to date.
 *
 * This is what makes a fresh install a single command: the bundle ships no
 * database file at all, and the first start creates the directory, applies every
 * migration and hands a working but empty database to the server. Running it
 * again on an existing database applies only what is missing, so it is safe on
 * every boot.
 */
export async function ensureDatabase(dataDir) {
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
    return { applied: count, total: journal.entries.length, dataDir };
  } finally {
    await client.close();
  }
}
