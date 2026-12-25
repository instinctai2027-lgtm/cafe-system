import { createDbHandle } from '@/db';
import { countTenantRows, findOrganizationBySlug, purgeTenant } from '@/db/tenant-admin';
import { loadEnvFiles, requireEnv } from '@/lib/load-env';

/**
 * Removes one organisation from a database that may also hold a real cafe.
 *
 *   npm run tenant:purge -- --keep costa-maadi --purge demo-cafe-group --confirm demo-cafe-group
 *
 * Three locks, because the failure this guards against - deleting the real
 * organisation on a shared database - cannot be undone by re-running anything:
 *
 * 1. `--keep` must name an organisation that **exists**. A typo in the thing you
 *    meant to protect stops the run instead of silently protecting nothing.
 * 2. `--purge` and `--confirm` must be the same slug. Reading what you are about
 *    to delete and typing it again is the difference between a decision and a
 *    keystroke.
 * 3. The counts of everything that will be deleted are printed, next to the
 *    counts of the organisation that will survive, before anything is touched.
 *
 * A dry run is the default: without `--confirm` it prints and stops.
 */

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

function printCounts(label: string, counts: Record<string, number>): void {
  const parts = Object.entries(counts).map(([key, value]) => `${value} ${key}`);
  console.log(`  ${label.padEnd(12)} ${parts.join(', ')}`);
}

async function main(): Promise<void> {
  loadEnvFiles();
  const url = requireEnv('DATABASE_URL');
  const nodeEnv = process.env.NODE_ENV ?? 'development';

  if (nodeEnv === 'production' && process.env.TENANT_ALLOW_PRODUCTION !== 'true') {
    throw new Error('Refusing to purge with NODE_ENV=production. Set TENANT_ALLOW_PRODUCTION=true to override.');
  }
  if (/neon\.tech|neon\.build/i.test(url) && process.env.TENANT_ALLOW_PRODUCTION !== 'true') {
    throw new Error('Refusing to purge a hosted database. Set TENANT_ALLOW_PRODUCTION=true to override.');
  }

  const keepSlug = arg('keep');
  const purgeSlug = arg('purge') ?? 'demo-cafe-group';
  const confirm = arg('confirm');

  if (!keepSlug) {
    throw new Error(
      'Refusing to run without --keep <slug>: name the organisation that must survive. Nothing was deleted.',
    );
  }
  if (keepSlug === purgeSlug) {
    throw new Error('--keep and --purge name the same organisation. Nothing was deleted.');
  }

  const handle = createDbHandle(url);
  const db = handle.db;
  try {
    const keep = await findOrganizationBySlug(db, keepSlug);
    if (!keep) {
      throw new Error(`No organisation with slug "${keepSlug}" exists. Nothing was deleted - check the slug you meant to keep.`);
    }
    const target = await findOrganizationBySlug(db, purgeSlug);
    if (!target) {
      throw new Error(`No organisation with slug "${purgeSlug}" exists. Nothing was deleted.`);
    }

    const keepCounts = await countTenantRows(db, keep.id);
    const targetCounts = await countTenantRows(db, target.id);

    console.log(`Database: ${url.replace(/:\/\/[^@]*@/, '://***@')}`);
    console.log('');
    console.log('WILL KEEP');
    printCounts(keep.slug, keepCounts);
    console.log('');
    console.log('WILL DELETE');
    printCounts(target.slug, targetCounts);
    console.log('');

    if (!confirm) {
      console.log('Dry run: nothing was deleted. To do it, add:');
      console.log(`  --confirm ${purgeSlug}`);
      return;
    }
    if (confirm !== purgeSlug) {
      throw new Error(`--confirm "${confirm}" does not match --purge "${purgeSlug}". Nothing was deleted.`);
    }

    await purgeTenant(db, target.id);

    const after = await countTenantRows(db, target.id);
    const kept = await countTenantRows(db, keep.id);
    console.log('DELETED');
    printCounts(target.slug, after);
    console.log('');
    console.log('STILL THERE');
    printCounts(keep.slug, kept);
    console.log('');
    console.log(
      Object.values(after).every((value) => value === 0)
        ? 'Purge complete: nothing of that organisation is left.'
        : 'Purge finished but rows remain; check the counts above before going further.',
    );
  } finally {
    await handle.close();
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
});
