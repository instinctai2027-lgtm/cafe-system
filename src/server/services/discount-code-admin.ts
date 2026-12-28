import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import type { Database } from '@/db';
import { withTransaction } from '@/db';
import { discountCodeRedemptions, discountCodes, orders, users } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';

/**
 * Discount codes.
 *
 * A code is a manager's decision, written down and handed to a cashier. Two
 * kinds exist because the shop needs two: a ONE_TIME code is spent by exactly
 * one order, and a STANDING code is a campaign (BLCKFRIDY10) that works until
 * it is revoked or expires.
 *
 * The value lives on the code and is copied onto the order when it is redeemed,
 * so revoking a code, editing it, or changing the menu never rewrites a
 * discount that was already given.
 */

export interface CreateCodeInput {
  readonly actor: SessionActor;
  readonly code: string;
  readonly mode: 'ONE_TIME' | 'STANDING';
  readonly kind: 'PERCENT' | 'AMOUNT';
  /** Basis points for PERCENT (1000 = 10%), minor units for AMOUNT. */
  readonly value: number;
  readonly reason: string;
  readonly label?: string;
  readonly branchId?: string | null;
  readonly expiresAt?: Date | null;
  /** STANDING only: NULL means unlimited. */
  readonly maxUses?: number | null;
  readonly meta?: { ip?: string | null; userAgent?: string | null };
}

export interface DiscountCodeView {
  readonly id: string;
  readonly code: string;
  readonly mode: 'ONE_TIME' | 'STANDING';
  readonly kind: 'PERCENT' | 'AMOUNT';
  readonly percentBp: number | null;
  readonly amountMinor: number | null;
  readonly label: string;
  readonly reason: string;
  readonly branchId: string | null;
  readonly maxUses: number | null;
  readonly usedCount: number;
  readonly expiresAt: string | null;
  readonly revokedAt: string | null;
  readonly createdAt: string;
  readonly spent: boolean;
}

const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;

function toView(row: typeof discountCodes.$inferSelect): DiscountCodeView {
  return {
    id: row.id,
    code: row.code,
    mode: row.mode,
    kind: row.kind,
    percentBp: row.percentBp,
    amountMinor: row.amountMinor,
    label: row.label,
    reason: row.reason,
    branchId: row.branchId,
    maxUses: row.maxUses,
    usedCount: row.usedCount,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
    spent: row.maxUses !== null && row.usedCount >= row.maxUses,
  };
}

function describe(kind: 'PERCENT' | 'AMOUNT', value: number, currency: string): string {
  if (kind === 'PERCENT') {
    const percent = value / 100;
    return `${Number.isInteger(percent) ? percent : percent.toFixed(2)}%`;
  }
  return `${(value / 100).toFixed(2)} ${currency}`;
}

export async function createDiscountCode(db: Database, input: CreateCodeInput): Promise<DiscountCodeView> {
  const code = input.code.trim().toUpperCase();
  if (!CODE_PATTERN.test(code)) {
    throw errors.validation('A code is 3 to 32 characters: letters, digits, dash or underscore.');
  }
  if (!Number.isInteger(input.value) || input.value <= 0) {
    throw errors.validation('Give the code a discount greater than zero.');
  }
  if (input.kind === 'PERCENT' && input.value > 10_000) {
    throw errors.validation('A percentage cannot be more than 100.');
  }
  if (input.reason.trim().length < 3) {
    throw errors.validation('Say what the code is for.');
  }
  if (input.expiresAt && input.expiresAt.getTime() <= Date.now()) {
    throw errors.validation('That expiry is already in the past.');
  }

  return withTransaction(db, async (tx) => {
    const tenantId = resolveTenantScope(input.actor, null);
    assertCan(input.actor, 'admin:manage', input.branchId ?? undefined);
    if (input.branchId) assertBranchAccess(input.actor, tenantId, input.branchId);

    const existing = await tx
      .select({ id: discountCodes.id })
      .from(discountCodes)
      .where(and(eq(discountCodes.tenantId, tenantId), eq(discountCodes.code, code)))
      .limit(1);
    if (existing[0]) throw errors.conflict('That code already exists.');

    const label = (input.label ?? '').trim() || describe(input.kind, input.value, 'EGP');
    const rows = await tx
      .insert(discountCodes)
      .values({
        tenantId,
        branchId: input.branchId ?? null,
        code,
        mode: input.mode,
        kind: input.kind,
        percentBp: input.kind === 'PERCENT' ? input.value : null,
        amountMinor: input.kind === 'AMOUNT' ? input.value : null,
        label,
        reason: input.reason.trim(),
        maxUses: input.mode === 'ONE_TIME' ? 1 : (input.maxUses ?? null),
        expiresAt: input.expiresAt ?? null,
        createdByUserId: input.actor.userId,
      })
      .returning();
    const created = rows[0];
    if (!created) throw errors.internal('The code could not be saved.');

    await writeAuditLog(tx, {
      tenantId,
      branchId: input.branchId ?? null,
      actorUserId: input.actor.userId,
      actorRole: input.actor.roles.map((role) => role.code).join(','),
      action: 'discount_code.created',
      entityType: 'discount_code',
      entityId: created.id,
      after: {
        code: created.code,
        mode: created.mode,
        kind: created.kind,
        value: input.value,
        maxUses: created.maxUses,
      },
      metadata: { reason: created.reason, expiresAt: created.expiresAt?.toISOString() ?? null },
      ip: input.meta?.ip ?? null,
      userAgent: input.meta?.userAgent ?? null,
    });

    return toView(created);
  });
}

export async function listDiscountCodes(db: Database, params: { actor: SessionActor }): Promise<DiscountCodeView[]> {
  const tenantId = resolveTenantScope(params.actor, null);
  assertCan(params.actor, 'admin:manage', undefined);

  const isPlatformWide = params.actor.roles.some((role) => role.code === 'SUPER_ADMIN');
  const branchIds = params.actor.roles
    .map((role) => role.branchId)
    .filter((id): id is string => Boolean(id));

  const scope = isPlatformWide
    ? undefined
    : or(isNull(discountCodes.branchId), branchIds.length > 0 ? inArray(discountCodes.branchId, branchIds) : undefined);

  const where = scope
    ? and(eq(discountCodes.tenantId, tenantId), scope)
    : eq(discountCodes.tenantId, tenantId);

  const rows = await db
    .select()
    .from(discountCodes)
    .where(where)
    .orderBy(desc(discountCodes.createdAt))
    .limit(200);
  return rows.map(toView);
}

export async function revokeDiscountCode(
  db: Database,
  params: { actor: SessionActor; codeId: string; meta?: { ip?: string | null; userAgent?: string | null } },
): Promise<DiscountCodeView> {
  return withTransaction(db, async (tx) => {
    const tenantId = resolveTenantScope(params.actor, null);
    const rows = await tx
      .select()
      .from(discountCodes)
      .where(and(eq(discountCodes.tenantId, tenantId), eq(discountCodes.id, params.codeId)))
      .for('update')
      .limit(1);
    const row = rows[0];
    if (!row) throw errors.notFound('Code not found.');
    assertCan(params.actor, 'admin:manage', row.branchId ?? undefined);
    if (row.revokedAt) return toView(row);

    const updated = await tx
      .update(discountCodes)
      .set({ revokedAt: new Date() })
      .where(eq(discountCodes.id, row.id))
      .returning();
    const after = updated[0];
    if (!after) throw errors.internal('The code could not be revoked.');

    await writeAuditLog(tx, {
      tenantId,
      branchId: row.branchId ?? null,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'discount_code.revoked',
      entityType: 'discount_code',
      entityId: row.id,
      before: { revokedAt: null },
      after: { revokedAt: after.revokedAt?.toISOString() ?? null },
      metadata: { code: row.code },
      ip: params.meta?.ip ?? null,
      userAgent: params.meta?.userAgent ?? null,
    });

    return toView(after);
  });
}

export interface CodePreview {
  readonly code: string;
  readonly mode: 'ONE_TIME' | 'STANDING';
  readonly kind: 'PERCENT' | 'AMOUNT';
  readonly label: string;
  readonly reason: string;
  readonly appliesMinor: number | null;
  readonly remainingUses: number | null;
  readonly expiresAt: string | null;
}

/**
 * What a code would do to this order, without doing it. The cashier screen uses
 * this to say "this code is 10%" before anything is applied, which is the whole
 * point of a code the manager wrote down.
 */
export async function previewDiscountCode(
  db: Database,
  params: { actor: SessionActor; code: string; orderId?: string; subtotalMinor?: number },
): Promise<CodePreview> {
  const tenantId = resolveTenantScope(params.actor, null);
  const normalized = params.code.trim().toUpperCase();
  const rows = await db
    .select()
    .from(discountCodes)
    .where(and(eq(discountCodes.tenantId, tenantId), eq(discountCodes.code, normalized)))
    .limit(1);
  const row = rows[0];
  // The reason is carried in `field` so a screen can say it in its own language:
  // a cashier at the counter needs to know which rule stopped the code.
  if (!row) throw errors.validation('That code does not exist.', [{ field: 'DISCOUNT_NOT_FOUND', message: 'unknown code' }]);
  if (row.revokedAt) throw errors.validation('That code has been cancelled.', [{ field: 'DISCOUNT_REVOKED', message: 'cancelled' }]);
  if (row.expiresAt && row.expiresAt.getTime() <= Date.now()) {
    throw errors.validation('That code has expired.', [{ field: 'DISCOUNT_EXPIRED', message: 'expired' }]);
  }
  if (row.maxUses !== null && row.usedCount >= row.maxUses) {
    throw errors.validation('That code has already been used.', [{ field: 'DISCOUNT_USED', message: 'used up' }]);
  }

  let appliesMinor: number | null = null;
  if (params.orderId) {
    const orderRows = await db
      .select({ subtotalMinor: orders.subtotalMinor, branchId: orders.branchId })
      .from(orders)
      .where(and(eq(orders.tenantId, tenantId), eq(orders.id, params.orderId)))
      .limit(1);
    const order = orderRows[0];
    if (order) {
      assertBranchAccess(params.actor, tenantId, order.branchId);
      if (row.branchId && row.branchId !== order.branchId) {
        throw errors.validation('That code belongs to another branch.', [
          { field: 'DISCOUNT_BRANCH', message: 'another branch' },
        ]);
      }
      appliesMinor =
        row.kind === 'PERCENT'
          ? Math.floor((order.subtotalMinor * (row.percentBp ?? 0)) / 10_000)
          : Math.min(row.amountMinor ?? 0, order.subtotalMinor);
    }
  } else if (params.subtotalMinor !== undefined) {
    // The till asks before the order exists: the same arithmetic, on the subtotal
    // it has rung up so far. The order's own discount is still computed by the
    // order path when the sale is made.
    const subtotal = Math.max(0, Math.trunc(params.subtotalMinor));
    appliesMinor =
      row.kind === 'PERCENT'
        ? Math.floor((subtotal * (row.percentBp ?? 0)) / 10_000)
        : Math.min(row.amountMinor ?? 0, subtotal);
  }

  return {
    code: row.code,
    mode: row.mode,
    kind: row.kind,
    label: row.label,
    reason: row.reason,
    appliesMinor,
    remainingUses: row.maxUses === null ? null : Math.max(0, row.maxUses - row.usedCount),
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
  };
}

/** Redemptions for one code, newest first — the manager's own audit of its use. */
export interface CodeRedemptionView {
  readonly orderId: string;
  /** The order number staff know, not a UUID. */
  readonly orderNumber: number;
  /** What the order was worth, so the discount can be read against it. */
  readonly orderTotalMinor: number;
  readonly appliedMinor: number;
  readonly redeemedAt: string;
  readonly redeemedBy: string | null;
}

export async function listCodeRedemptions(
  db: Database,
  params: { actor: SessionActor; codeId: string },
): Promise<CodeRedemptionView[]> {
  const tenantId = resolveTenantScope(params.actor, null);
  assertCan(params.actor, 'admin:manage', undefined);
  const rows = await db
    .select({
      orderId: discountCodeRedemptions.orderId,
      orderNumber: orders.orderNumber,
      orderTotalMinor: orders.totalMinor,
      appliedMinor: discountCodeRedemptions.appliedMinor,
      redeemedAt: discountCodeRedemptions.createdAt,
      redeemedBy: users.fullName,
    })
    .from(discountCodeRedemptions)
    .innerJoin(orders, and(eq(orders.tenantId, discountCodeRedemptions.tenantId), eq(orders.id, discountCodeRedemptions.orderId)))
    .leftJoin(users, eq(users.id, discountCodeRedemptions.redeemedByUserId))
    .where(and(eq(discountCodeRedemptions.tenantId, tenantId), eq(discountCodeRedemptions.codeId, params.codeId)))
    .orderBy(desc(discountCodeRedemptions.createdAt))
    .limit(200);
  return rows.map((row) => ({ ...row, redeemedAt: row.redeemedAt.toISOString() }));
}

/**
 * One code, with who created it.
 *
 * The list screen shows the state of every code; this answers "what is this one,
 * and who made it" when a manager taps a row, so the creator travels with it.
 */
export async function getDiscountCode(
  db: Database,
  params: { actor: SessionActor; codeId: string },
): Promise<DiscountCodeView & { createdByName: string | null }> {
  const tenantId = resolveTenantScope(params.actor, null);
  assertCan(params.actor, 'admin:manage', undefined);
  const rows = await db
    .select({ code: discountCodes, createdByName: users.fullName })
    .from(discountCodes)
    .leftJoin(users, eq(users.id, discountCodes.createdByUserId))
    .where(and(eq(discountCodes.tenantId, tenantId), eq(discountCodes.id, params.codeId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw errors.notFound('Code not found.');
  return { ...toView(row.code), createdByName: row.createdByName };
}
