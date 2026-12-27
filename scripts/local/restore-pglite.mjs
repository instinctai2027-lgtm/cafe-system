import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Puts a backup back.
 *
 *   node scripts/local/restore-pglite.mjs <backup.tar.gz> <target-dir>
 *
 * The target directory is emptied first, because a restore must not merge two
 * databases. With the till stopped and the target being `data/pgdata`, this is how a
 * machine is recovered after a disk failure or a bad day; `restore-test.mjs` runs the
 * same command against a throwaway copy and then starts the app on it.
 */
const [backup, target] = process.argv.slice(2);
if (!backup || !target) {
  console.error('usage: restore-pglite.mjs <backup.tar.gz> <target-dir>');
  process.exit(1);
}
if (!existsSync(backup)) {
  console.error(`No backup at ${backup}`);
  process.exit(1);
}

const targetDir = resolve(target);
rmSync(targetDir, { recursive: true, force: true });
mkdirSync(targetDir, { recursive: true });
execFileSync('tar', ['-xzf', resolve(backup), '-C', targetDir, '--strip-components=1'], {
  stdio: ['ignore', 'ignore', 'inherit'],
});
console.log(`restored ${backup} into ${targetDir}`);
