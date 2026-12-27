import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { createDbHandle } from '@/db';
import { branches, diningTables, organizations, roles, userBranches, userRoles, users } from '@/db/schema';
import { hashSecret } from '@/server/auth/password';
import { loadEnvFiles, requireEnv } from '@/lib/load-env';
import { emailTaken, findOrganizationBySlug } from '@/db/tenant-admin';

/**
 * Creates the first real organisation: one organisation, one branch, one admin.
 *
 *   npm run tenant:create -- --org-name "Costa Maadi" --slug costa-maadi \
 *     --branch "Maadi" --admin-email owner@example.com --admin-name "Owner Name" \
 *     --service-bp 500 --tax-bp 0
 *
 * The password is generated here, hashed into the database, and printed **once**
 * to this terminal. It is never written to a file and never logged again; if it
 * is lost, the fix is to set a new one from /admin/people, not to run this twice.
 *
 * Refuses a hosted database unless TENANT_ALLOW_PRODUCTION=true, the same guard
 * the seed uses, because running it against the wrong database creates a real
 * organisation nobody asked for.
 */

interface Options {
  orgName: string;
  slug: string;
  branchName: string;
  currency: string;
  timezone: string;
  taxRateBp: number;
  serviceChargeBp: number;
  adminEmail: string;
  adminName: string;
  adminRole: 'SUPER_ADMIN' | 'BRANCH_MANAGER';
  tables: number;
}

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return undefined;
  return process.argv[index + 1];
}

function parseOptions(): Options {
  const orgName = arg('org-name');
  const slug = arg('slug');
  const adminEmail = arg('admin-email');
  const adminName = arg('admin-name') ?? 'Owner';
  const branchName = arg('branch') ?? 'Main';

  if (!orgName || !slug || !adminEmail) {
    throw new Error(
      'Required: --org-name "..." --slug slug --admin-email someone@example.com (optional: --admin-name, --branch, --currency, --timezone, --tax-bp, --service-bp, --tables)',
    );
  }
  if (!/^[a-z0-9-]{3,40}$/.test(slug)) {
    throw new Error('--slug must be 3-40 characters of a-z, 0-9 and dashes.');
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(adminEmail)) {
    throw new Error('--admin-email does not look like an email address.');
  }

  const int = (value: string | undefined, fallback: number, label: string): number => {
    if (value === undefined) return fallback;
    const parsed = Number.parseInt(value, 10);
    if (!Number.isInteger(parsed) || parsed < 0) throw new Error(`--${label} must be a non-negative integer.`);
    return parsed;
  };

  return {
    orgName,
    slug,
    branchName,
    currency: (arg('currency') ?? 'EGP').toUpperCase(),
    timezone: arg('timezone') ?? 'Africa/Cairo',
    taxRateBp: int(arg('tax-bp'), 0, 'tax-bp'),
    serviceChargeBp: int(arg('service-bp'), 0, 'service-bp'),
    adminEmail: adminEmail.toLowerCase(),
    adminName,
    adminRole: (arg('admin-role') ?? 'SUPER_ADMIN') as Options['adminRole'],
    tables: int(arg('tables'), 0, 'tables'),
  };
}

function generatePassword(): string {
  // 18 random bytes as base64url: long enough that nobody guesses it, and short
  // enough to type from a screen once.
  return randomBytes(18).toString('base64url');
}

async function main(): Promise<void> {
  loadEnvFiles();
  const options = parseOptions();
  const url = requireEnv('DATABASE_URL');
  const nodeEnv = process.env.NODE_ENV ?? 'development';

  if (nodeEnv === 'production' && process.env.TENANT_ALLOW_PRODUCTION !== 'true') {
    throw new Error('Refusing to create a tenant with NODE_ENV=production. Set TENANT_ALLOW_PRODUCTION=true to override.');
  }
  if (/neon\.tech|neon\.build/i.test(url) && process.env.TENANT_ALLOW_PRODUCTION !== 'true') {
    throw new Error('Refusing to create a tenant on a hosted database. Set TENANT_ALLOW_PRODUCTION=true to override.');
  }

  const handle = createDbHandle(url);
  const db = handle.db;
  try {
    if (await findOrganizationBySlug(db, options.slug)) {
      throw new Error(`An organisation with slug "${options.slug}" already exists.`);
    }
    if (await emailTaken(db, options.adminEmail)) {
      throw new Error(`Someone already signs in with ${options.adminEmail}.`);
    }

    const roleRows = await db.select({ id: roles.id, code: roles.code }).from(roles).where(eq(roles.code, options.adminRole)).limit(1);
    const role = roleRows[0];
    if (!role) throw new Error(`Role ${options.adminRole} is not in the roles table; run the migrations first.`);

    const password = generatePassword();
    const passwordHash = await hashSecret(password);

    const created = await db.transaction(async (tx) => {
      const orgRows = await tx
        .insert(organizations)
        .values({
          name: options.orgName,
          slug: options.slug,
          currency: options.currency,
          timezone: options.timezone,
          defaultTaxRateBp: options.taxRateBp,
          isActive: true,
        })
        .returning({ id: organizations.id });
      const organizationId = orgRows[0]!.id;

      const branchRows = await tx
        .insert(branches)
        .values({
          tenantId: organizationId,
          name: options.branchName,
          code: options.branchName.toUpperCase().replace(/[^A-Z0-9]/g, '-').slice(0, 20) || 'MAIN',
          timezone: options.timezone,
          currency: options.currency,
          taxRateBp: options.taxRateBp,
          serviceChargeBp: options.serviceChargeBp,
          kioskToken: randomBytes(16).toString('hex'),
        })
        .returning({ id: branches.id });
      const branchId = branchRows[0]!.id;

      const userRows = await tx
        .insert(users)
        .values({
          tenantId: organizationId,
          email: options.adminEmail,
          fullName: options.adminName,
          passwordHash,
          pinHash: null,
          isPlatformAdmin: false,
          // The password was generated and printed once; its owner must replace it.
          mustChangePassword: true,
        })
        .returning({ id: users.id });
      const userId = userRows[0]!.id;

      await tx.insert(userRoles).values({ userId, roleId: role.id, tenantId: organizationId, branchId });
      await tx.insert(userBranches).values({ userId, branchId, tenantId: organizationId });

      if (options.tables > 0) {
        await tx.insert(diningTables).values(
          Array.from({ length: options.tables }, (_, index) => ({
            tenantId: organizationId,
            branchId,
            tableNumber: `T${index + 1}`,
            floor: 'Ground',
            capacity: 4,
            qrToken: randomBytes(16).toString('hex'),
          })),
        );
      }

      return { organizationId, branchId, userId };
    });

    console.log('Organisation created.');
    console.log(`  organisation : ${options.orgName} (${options.slug}) ${created.organizationId}`);
    console.log(`  branch       : ${options.branchName} ${created.branchId}`);
    console.log(`  admin        : ${options.adminEmail} ${created.userId} (${options.adminRole})`);
    console.log(`  rates        : service ${options.serviceChargeBp} bp, tax ${options.taxRateBp} bp`);
    console.log(`  tables       : ${options.tables}`);
    console.log('');
    console.log(`  PASSWORD (shown once, not stored anywhere in clear): ${password}`);
    console.log('');
    console.log('Next: add the menu and staff from /admin, and set the tables’ QR codes from the branch.');
  } finally {
    await handle.close();
  }
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
});
