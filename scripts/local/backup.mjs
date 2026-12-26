import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadEnv, requireEnv, redact } from './env.mjs';

/**
 * Takes a logical backup with pg_dump and proves the file is readable.
 *
 * A dump that cannot be listed is not a backup, so every run finishes by asking
 * pg_restore to read the archive's table of contents. Old dumps are pruned to
 * `BACKUP_KEEP` files (default 14) and the newest one is never deleted.
 */
loadEnv();

const databaseUrl = requireEnv('DATABASE_URL');
const outDir = resolve(process.cwd(), process.env.BACKUP_DIR ?? 'backups');
const keep = Number.parseInt(process.env.BACKUP_KEEP ?? '14', 10);
const pgDump = process.env.PG_DUMP ?? 'pg_dump';
const pgRestore = process.env.PG_RESTORE ?? 'pg_restore';

if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
const file = resolve(outDir, `cafe-${stamp}.dump`);

try {
  execFileSync(pgDump, ['--format=custom', '--no-owner', '--no-privileges', `--file=${file}`, databaseUrl], {
    stdio: ['ignore', 'inherit', 'inherit'],
  });
} catch (error) {
  console.error(`[error] pg_dump failed for ${redact(databaseUrl)}`);
  process.exit(1);
}

let entries = 0;
try {
  const listing = execFileSync(pgRestore, ['--list', file], { encoding: 'utf8' });
  entries = listing.split('\n').filter((line) => line && !line.startsWith(';')).length;
} catch {
  console.error('[error] the dump was written but pg_restore cannot read it');
  process.exit(1);
}

const sizeMb = (statSync(file).size / 1024 ** 2).toFixed(1);
console.log(`backup ok: ${file} (${sizeMb} MB, ${entries} objects)`);

const dumps = readdirSync(outDir)
  .filter((name) => /^cafe-.*\.dump$/.test(name))
  .map((name) => ({ name, time: statSync(resolve(outDir, name)).mtimeMs }))
  .sort((a, b) => b.time - a.time);

for (const old of dumps.slice(Math.max(keep, 1))) {
  unlinkSync(resolve(outDir, old.name));
  console.log(`pruned ${old.name}`);
}
