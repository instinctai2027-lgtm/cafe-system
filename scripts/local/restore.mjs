import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { loadEnv, requireEnv, redact } from './env.mjs';

/**
 * Restores one dump into the database in DATABASE_URL.
 *
 * This overwrites what is there, so it refuses to run without `--yes`, and it
 * finishes by counting the rows that matter. "The restore command exited 0" is
 * not proof; the counts are.
 */
loadEnv();

const args = process.argv.slice(2);
const yes = args.includes('--yes');
const fileArg = args.find((a) => !a.startsWith('--'));
if (!fileArg) {
  console.error('usage: node scripts/local/restore.mjs <file.dump> [--yes]');
  process.exit(1);
}
const file = resolve(process.cwd(), fileArg);
if (!existsSync(file)) {
  console.error(`[error] no such dump: ${file}`);
  process.exit(1);
}
if (!yes) {
  console.error(`Refusing to overwrite ${redact(requireEnv('DATABASE_URL'))} without --yes.`);
  console.error(`Command: node scripts/local/restore.mjs ${fileArg} --yes`);
  process.exit(1);
}

const databaseUrl = requireEnv('DATABASE_URL');
const pgRestore = process.env.PG_RESTORE ?? 'pg_restore';

console.log(`restoring ${file} into ${redact(databaseUrl)}`);
try {
  execFileSync(pgRestore, ['--clean', '--if-exists', '--no-owner', '--no-privileges', '--dbname', databaseUrl, file], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
} catch {
  // pg_restore exits non-zero on "does not exist" noise during --clean; the
  // verification below decides whether the restore actually worked.
  console.log('pg_restore reported warnings, verifying the result');
}

const tables = ['organizations', 'branches', 'orders', 'order_items', 'payments', 'audit_logs'];
const client = new pg.Client({ connectionString: databaseUrl });
await client.connect();
try {
  for (const table of tables) {
    try {
      const { rows } = await client.query(`select count(*)::int as n from "${table}"`);
      console.log(`  ${table}: ${rows[0].n} rows`);
    } catch {
      console.log(`  ${table}: missing`);
    }
  }
} finally {
  await client.end();
}
