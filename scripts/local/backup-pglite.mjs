import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { loadEnv } from './env.mjs';

/**
 * Copies the cafe's database to a file, and to a stick or drive when one is plugged in.
 *
 * The database is a Postgres data directory on this machine (PGlite). It allows one
 * process at a time, so it is copied with the till stopped: `deploy/cafe-backup.sh`
 * stops the service, runs this, and starts it again - a few seconds at 03:00. A data
 * directory copied while nothing is writing to it is a complete, restorable database;
 * that is what `restore-pglite.mjs` puts back and `restore-test.mjs` proves.
 *
 * The newest copies are kept and the oldest pruned. The copy onto a separate device
 * is what makes the backup survive the machine itself.
 *
 *   node scripts/local/backup-pglite.mjs
 *
 * Environment:
 *   PGLITE_DIR   database directory (default data/pgdata)
 *   BACKUP_DIR   where copies are kept (default backups)
 *   BACKUP_KEEP  how many copies to keep (default 30)
 *   BACKUP_USB   a mounted stick or drive; the copy is duplicated there when present
 */
loadEnv();

const dataDir = resolve(process.cwd(), process.env.PGLITE_DIR ?? 'data/pgdata');
const outDir = resolve(process.cwd(), process.env.BACKUP_DIR ?? 'backups');
const keep = Number.parseInt(process.env.BACKUP_KEEP ?? '30', 10);

if (!existsSync(dataDir)) {
  console.error(`No database at ${dataDir}`);
  process.exit(1);
}
if (!existsSync(outDir)) mkdirSync(outDir, { recursive: true });

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const file = resolve(outDir, `cafe-${stamp}.tar.gz`);

try {
  // -C into the parent and archive the directory by name, so a restore unpacks
  // `pgdata/` back where it belongs.
  execFileSync('tar', ['-czf', file, '-C', dirname(dataDir), resolve(dataDir).split('/').pop()], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
} catch (error) {
  console.error(`Could not copy ${dataDir}: ${error instanceof Error ? error.message : error}`);
  process.exit(1);
}
writeFileSync(resolve(outDir, 'last-run.json'), JSON.stringify({ at: new Date().toISOString(), ok: true, file }, null, 2));
console.log(`backup written: ${file} (${Math.round(statSync(file).size / 1024)} KB)`);

const usb = process.env.BACKUP_USB?.trim();
if (usb && existsSync(usb)) {
  const copy = resolve(usb, `cafe-${stamp}.tar.gz`);
  copyFileSync(file, copy);
  console.log(`second copy: ${copy}`);
} else if (usb) {
  console.log(`BACKUP_USB is set to ${usb} but nothing is mounted there - second copy skipped`);
}

const files = readdirSync(outDir)
  .filter((name) => name.startsWith('cafe-') && name.endsWith('.tar.gz'))
  .sort();
let removed = 0;
while (files.length > keep) {
  const oldest = files.shift();
  if (oldest) {
    rmSync(resolve(outDir, oldest), { force: true });
    removed += 1;
  }
}
console.log(`keeping ${files.length} backups in ${outDir}${removed ? ` (removed ${removed} old)` : ''}`);
