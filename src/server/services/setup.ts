import { eq } from 'drizzle-orm';
import type { Database, Db } from '@/db';
import { branches, organizations, roles, userBranches, userRoles, users } from '@/db/schema';
import { hashSecret } from '@/server/auth/password';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';

/**
 * First run.
 *
 * The app is shipped with an empty database: no cafe, no staff, no menu. The
 * first person to open it becomes the owner of the first organisation and its
 * first branch, and that is the only time this screen does anything - once an
 * organisation exists the door closes and the app asks for a password instead.
 *
 * The roles themselves are rows, not code, so an empty database has none of
 * them; they are created here before the owner is given one.
 */
const ROLE_ROWS = [
  { code: 'SUPER_ADMIN', name: 'Platform administrator', description: 'Runs the platform itself, outside any one cafe.' },
  { code: 'OWNER', name: 'Owner', description: 'Every branch of one cafe, including its money and its staff.' },
  { code: 'BRANCH_MANAGER', name: 'Branch manager', description: 'One branch: its menu, its stock, its shifts and its reports.' },
  { code: 'CASHIER', name: 'Cashier', description: 'Takes orders and payments at the counter.' },
  { code: 'WAITER', name: 'Waiter', description: 'Takes orders at the tables.' },
  { code: 'BARISTA', name: 'Barista', description: 'Prepares the orders sent to the bar and the kitchen.' },
] as const;

export interface SetupInput {
  readonly organizationName: string;
  readonly branchName: string;
  readonly ownerName: string;
  readonly email: string;
  readonly password: string;
  readonly timezone?: string;
  readonly currency?: string;
}

export interface SetupResult {
  readonly tenantId: string;
  readonly branchId: string;
  readonly userId: string;
}

/** True once any organisation exists. One is enough: the app serves one cafe. */
export async function isSetupComplete(db: Db): Promise<boolean> {
  const rows = await db.select({ id: organizations.id }).from(organizations).limit(1);
  return rows.length > 0;
}

function slugFor(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  // A slug is a URL part: an Arabic name would produce a percent-encoded one, so
  // anything that is not plain ASCII falls back to the kind of thing it is.
  const ascii = /^[a-z0-9-]+$/.test(base) && base.length >= 2 ? base : 'cafe';
  return `${ascii}-${Math.random().toString(36).slice(2, 7)}`;
}

export async function runSetup(db: Database, input: SetupInput): Promise<SetupResult> {
  const email = input.email.trim().toLowerCase();
  const currency = (input.currency ?? 'EGP').toUpperCase().slice(0, 3);
  const timezone = input.timezone ?? 'Africa/Cairo';

  return db.transaction(async (tx) => {
    // Checked inside the transaction: two people opening a fresh install at the
    // same moment must not both become the owner.
    const existing = await tx.select({ id: organizations.id }).from(organizations).limit(1);
    if (existing.length > 0) throw errors.conflict('This cafe is already set up.');

    const takenEmail = await tx.select({ id: users.id }).from(users).limit(1);
    if (takenEmail.length > 0) throw errors.conflict('This cafe is already set up.');

    for (const role of ROLE_ROWS) {
      const found = await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, role.code)).limit(1);
      if (found.length === 0) {
        await tx.insert(roles).values({ code: role.code, name: role.name, description: role.description, isSystem: true });
      }
    }

    const [organization] = await tx
      .insert(organizations)
      .values({
        name: input.organizationName.trim(),
        slug: slugFor(input.organizationName),
        currency,
        timezone,
        defaultTaxRateBp: 0,
        isActive: true,
      })
      .returning({ id: organizations.id });

    const [branch] = await tx
      .insert(branches)
      .values({
        tenantId: organization.id,
        name: input.branchName.trim(),
        code: input.branchName.trim().slice(0, 12).toUpperCase().replace(/\s+/g, '-') || 'MAIN',
        timezone,
        currency,
        taxRateBp: 0,
        serviceChargeBp: 0,
        isActive: true,
      })
      .returning({ id: branches.id });

    const [owner] = await tx
      .insert(users)
      .values({
        tenantId: organization.id,
        email,
        fullName: input.ownerName.trim(),
        passwordHash: await hashSecret(input.password),
        pinHash: null,
        isPlatformAdmin: false,
        isActive: true,
        // The owner chose this password themselves, so nothing is pending.
        mustChangePassword: false,
      })
      .returning({ id: users.id });

    const [ownerRole] = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.code, 'OWNER'))
      .limit(1);

    await tx.insert(userRoles).values({
      userId: owner.id,
      roleId: ownerRole.id,
      tenantId: organization.id,
      branchId: branch.id,
    });
    await tx.insert(userBranches).values({
      userId: owner.id,
      branchId: branch.id,
      tenantId: organization.id,
    });

    await writeAuditLog(tx as unknown as Db, {
      tenantId: organization.id,
      actorUserId: owner.id,
      action: 'setup.completed',
      entityType: 'organization',
      entityId: organization.id,
      metadata: { branchId: branch.id, email },
    });

    return { tenantId: organization.id, branchId: branch.id, userId: owner.id };
  });
}
