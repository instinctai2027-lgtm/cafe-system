import { and, eq, inArray } from 'drizzle-orm';
import type { Database, Db } from '@/db';
import { branches, roles, userBranches, userRoles } from '@/db/schema';
import { hasPermission } from '@/server/auth/permissions';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';
import { withReadRetry } from '@/db/retry';

export interface BranchView {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly currency: string;
  readonly timezone: string;
  readonly serviceChargeBp: number;
  readonly taxRateBp: number;
  readonly receiptHeader: string | null;
  readonly receiptFooter: string | null;
  readonly serviceMode: 'WAITER_SERVICE' | 'SELF_SERVICE';
  /** Handing an order over needs its receipt scanned. */
  readonly deliveryScanRequired: boolean;
  readonly loyaltyPointsPerUnit: number;
  readonly loyaltyMaxRedeemBp: number;
  readonly loyaltyPointValueMinor: number;
}

export async function listBranchesForActor(db: Db, actor: SessionActor): Promise<BranchView[]> {
  return withReadRetry(() => loadBranchesForActor(db, actor));
}

async function loadBranchesForActor(db: Db, actor: SessionActor): Promise<BranchView[]> {
  if (!actor.tenantId) {
    const rows = await db.select().from(branches).where(eq(branches.isActive, true));
    return rows.map(toView);
  }
  // A tenant-wide role sees every branch of the organisation; a branch-pinned one
  // sees only the branches it is assigned to.
  const tenantWide = actor.isPlatformAdmin === true || actor.roles.some((role) => role.branchId === null);
  if (tenantWide) {
    const all = await db
      .select()
      .from(branches)
      .where(and(eq(branches.tenantId, actor.tenantId), eq(branches.isActive, true)));
    return all.map(toView);
  }
  const ids = actor.branchIds.length > 0 ? actor.branchIds : ['00000000-0000-0000-0000-000000000000'];
  const rows = await db
    .select()
    .from(branches)
    .where(and(eq(branches.tenantId, actor.tenantId), eq(branches.isActive, true), inArray(branches.id, ids)));
  return rows.map(toView);
}

function toView(row: typeof branches.$inferSelect): BranchView {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    currency: row.currency,
    timezone: row.timezone,
    serviceChargeBp: row.serviceChargeBp,
    serviceMode: row.serviceMode,
    deliveryScanRequired: row.deliveryScanRequired,
    taxRateBp: row.taxRateBp,
    receiptHeader: row.receiptHeader,
    receiptFooter: row.receiptFooter,
    loyaltyPointsPerUnit: row.loyaltyPointsPerUnit,
    loyaltyMaxRedeemBp: row.loyaltyMaxRedeemBp,
    loyaltyPointValueMinor: row.loyaltyPointValueMinor,
  };
}

/**
 * Branch management.
 *
 * Creating a branch needs a tenant-wide admin: a branch manager's role is pinned
 * to their own branch, so `assertCan` without a branch id refuses them. Editing
 * settings is allowed for anyone with `admin:manage` on that branch, because
 * that is the person who actually runs it.
 */
const CODE_SHAPE = /^[A-Z0-9][A-Z0-9-]{1,31}$/;
const CURRENCY_SHAPE = /^[A-Z]{3}$/;

function assertSettings(input: {
  name?: string;
  code?: string;
  currency?: string;
  timezone?: string;
  taxRateBp?: number;
  serviceChargeBp?: number;
}): void {
  if (input.name !== undefined && input.name.trim().length < 2) {
    throw errors.validation('Enter the branch name.');
  }
  if (input.code !== undefined && !CODE_SHAPE.test(input.code.trim().toUpperCase())) {
    throw errors.validation('A branch code is 2 to 32 characters: capitals, digits and dashes.');
  }
  if (input.currency !== undefined && !CURRENCY_SHAPE.test(input.currency)) {
    throw errors.validation('Use a three-letter currency code, such as EGP.');
  }
  if (input.timezone !== undefined) {
    try {
      new Intl.DateTimeFormat('en-GB', { timeZone: input.timezone });
    } catch {
      throw errors.validation('That time zone is not one the system knows.');
    }
  }
  for (const [field, value] of [
    ['tax', input.taxRateBp],
    ['service charge', input.serviceChargeBp],
  ] as const) {
    if (value !== undefined && (value < 0 || value > 10_000)) {
      throw errors.validation(`The ${field} rate must be between 0 and 100 percent.`);
    }
  }
}

export interface CreateBranchInput {
  readonly actor: SessionActor;
  readonly name: string;
  readonly code: string;
  readonly currency?: string;
  readonly timezone?: string;
  readonly taxRateBp?: number;
  readonly serviceChargeBp?: number;
  readonly address?: string | null;
  readonly phone?: string | null;
  readonly receiptHeader?: string | null;
  readonly receiptFooter?: string | null;
}

export async function createBranch(db: Database, input: CreateBranchInput): Promise<{ branchId: string }> {
  assertCan(input.actor, 'admin:manage');
  // Opening a branch with a tax or service rate is the same decision as changing
  // one later, so it needs the same permission.
  if (input.taxRateBp !== undefined || input.serviceChargeBp !== undefined) {
    assertCan(input.actor, 'branch:rates');
  }
  const tenantId = resolveTenantScope(input.actor, input.actor.tenantId);
  assertSettings(input);

  const code = input.code.trim().toUpperCase();
  const name = input.name.trim();

  return db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.tenantId, tenantId), eq(branches.code, code)))
      .limit(1);
    if (existing[0]) throw errors.conflict('Another branch already uses that code.');

    const inserted = await tx
      .insert(branches)
      .values({
        tenantId,
        name,
        code,
        currency: input.currency ?? 'EGP',
        timezone: input.timezone ?? 'Africa/Cairo',
        taxRateBp: input.taxRateBp ?? 0,
        serviceChargeBp: input.serviceChargeBp ?? 0,
        address: input.address ?? null,
        phone: input.phone ?? null,
        receiptHeader: input.receiptHeader ?? null,
        receiptFooter: input.receiptFooter ?? null,
      })
      .returning({ id: branches.id });
    const branchId = inserted[0]!.id;

    // Whoever opens a branch has to be able to run it: without this row the new
    // branch is invisible to its creator the moment the page reloads, and without
    // the role copy below they would see it but be refused every change.
    if (!input.actor.isPlatformAdmin) {
      await tx
        .insert(userBranches)
        .values({ userId: input.actor.userId, branchId, tenantId })
        .onConflictDoNothing();

      // The actor's own roles are pinned to their current branch, so ask the
      // permission matrix about the role code itself rather than the assignment.
      const grantingRoles = input.actor.roles.filter((role) =>
        hasPermission(
          { ...input.actor, roles: [{ code: role.code, branchId: null }], branchIds: [branchId] },
          'admin:manage',
          branchId,
        ),
      );
      for (const role of grantingRoles) {
        const roleRow = (await tx.select({ id: roles.id }).from(roles).where(eq(roles.code, role.code)).limit(1))[0];
        if (!roleRow) continue;
        await tx
          .insert(userRoles)
          .values({ userId: input.actor.userId, roleId: roleRow.id, tenantId, branchId })
          .onConflictDoNothing();
      }
    }

    await writeAuditLog(tx, {
      tenantId,
      branchId,
      actorUserId: input.actor.userId,
      actorRole: input.actor.roles.map((role) => role.code).join(','),
      action: 'branch.create',
      entityType: 'branch',
      entityId: branchId,
      after: { name, code },
    });

    return { branchId };
  });
}

export interface UpdateBranchInput {
  readonly actor: SessionActor;
  readonly branchId: string;
  readonly name?: string;
  readonly currency?: string;
  readonly timezone?: string;
  readonly taxRateBp?: number;
  readonly serviceChargeBp?: number;
  readonly address?: string | null;
  readonly phone?: string | null;
  readonly receiptHeader?: string | null;
  readonly receiptFooter?: string | null;
  readonly isActive?: boolean;
  readonly serviceMode?: 'WAITER_SERVICE' | 'SELF_SERVICE';
  /** Loyalty points a customer earns per whole unit of currency spent. */
  readonly loyaltyPointsPerUnit?: number;
  /** The share of an order's value that points may cover, in basis points. */
  readonly loyaltyMaxRedeemBp?: number;
  /** What one point is worth when spent, in minor units. */
  readonly loyaltyPointValueMinor?: number;
  /** Whether handing an order over requires scanning its receipt. */
  readonly deliveryScanRequired?: boolean;
}

export async function updateBranchSettings(db: Database, input: UpdateBranchInput): Promise<BranchView> {
  const tenantId = resolveTenantScope(input.actor, input.actor.tenantId);
  assertBranchAccess(input.actor, tenantId, input.branchId);
  assertCan(input.actor, 'admin:manage', input.branchId);
  // The tax and service-charge rates decide what every customer pays, so they are
  // not part of a branch manager's remit: the owner or the platform admin sets
  // them. Everything else on the branch stays available to the manager.
  if (input.taxRateBp !== undefined || input.serviceChargeBp !== undefined) {
    assertCan(input.actor, 'branch:rates', input.branchId);
  }
  // Points decide what a customer's order is worth, so they carry the same weight
  // as the tax and service rates: the owner sets them, a manager does not.
  if (
    input.loyaltyPointsPerUnit !== undefined ||
    input.loyaltyMaxRedeemBp !== undefined ||
    input.loyaltyPointValueMinor !== undefined
  ) {
    assertCan(input.actor, 'branch:rates', input.branchId);
    if (input.loyaltyPointsPerUnit !== undefined && (input.loyaltyPointsPerUnit < 0 || input.loyaltyPointsPerUnit > 10_000)) {
      throw errors.validation('Points per unit must be between 0 and 10000.');
    }
    if (input.loyaltyMaxRedeemBp !== undefined && (input.loyaltyMaxRedeemBp < 0 || input.loyaltyMaxRedeemBp > 10_000)) {
      throw errors.validation('The share of an order points may cover must be between 0 and 100 percent.');
    }
  }
  assertSettings(input);

  const { actor, branchId, ...changes } = input;

  return db.transaction(async (tx) => {
    const rows = await tx
      .select()
      .from(branches)
      .where(and(eq(branches.id, branchId), eq(branches.tenantId, tenantId)))
      .limit(1);
    const before = rows[0];
    if (!before) throw errors.notFound('Branch not found.');

    const patch: Partial<typeof branches.$inferInsert> = { updatedAt: new Date() };
    if (changes.name !== undefined) patch.name = changes.name.trim();
    if (changes.currency !== undefined) patch.currency = changes.currency;
    if (changes.timezone !== undefined) patch.timezone = changes.timezone;
    if (changes.taxRateBp !== undefined) patch.taxRateBp = changes.taxRateBp;
    if (changes.serviceChargeBp !== undefined) patch.serviceChargeBp = changes.serviceChargeBp;
    if (changes.address !== undefined) patch.address = changes.address;
    if (changes.phone !== undefined) patch.phone = changes.phone;
    if (changes.receiptHeader !== undefined) patch.receiptHeader = changes.receiptHeader;
    if (changes.receiptFooter !== undefined) patch.receiptFooter = changes.receiptFooter;
    if (changes.isActive !== undefined) patch.isActive = changes.isActive;
    if (changes.serviceMode !== undefined) patch.serviceMode = changes.serviceMode;
    if (changes.deliveryScanRequired !== undefined) {
      patch.deliveryScanRequired = changes.deliveryScanRequired;
    }
    if (changes.loyaltyPointsPerUnit !== undefined) {
      patch.loyaltyPointsPerUnit = changes.loyaltyPointsPerUnit;
    }
    if (changes.loyaltyMaxRedeemBp !== undefined) patch.loyaltyMaxRedeemBp = changes.loyaltyMaxRedeemBp;
    if (changes.loyaltyPointValueMinor !== undefined) {
      patch.loyaltyPointValueMinor = changes.loyaltyPointValueMinor;
    }

    const updated = await tx
      .update(branches)
      .set(patch)
      .where(and(eq(branches.id, branchId), eq(branches.tenantId, tenantId)))
      .returning();

    await writeAuditLog(tx, {
      tenantId,
      branchId,
      actorUserId: actor.userId,
      actorRole: actor.roles.map((role) => role.code).join(','),
      action: 'branch.update',
      entityType: 'branch',
      entityId: branchId,
      before: {
        loyaltyPointsPerUnit: before.loyaltyPointsPerUnit,
        loyaltyMaxRedeemBp: before.loyaltyMaxRedeemBp,
        name: before.name,
        currency: before.currency,
        timezone: before.timezone,
        taxRateBp: before.taxRateBp,
        serviceChargeBp: before.serviceChargeBp,
        isActive: before.isActive,
      },
      after: {
        loyaltyPointsPerUnit: updated[0]!.loyaltyPointsPerUnit,
        loyaltyMaxRedeemBp: updated[0]!.loyaltyMaxRedeemBp,
        name: updated[0]!.name,
        currency: updated[0]!.currency,
        timezone: updated[0]!.timezone,
        taxRateBp: updated[0]!.taxRateBp,
        serviceChargeBp: updated[0]!.serviceChargeBp,
        isActive: updated[0]!.isActive,
      },
    });

    return toView(updated[0]!);
  });
}
