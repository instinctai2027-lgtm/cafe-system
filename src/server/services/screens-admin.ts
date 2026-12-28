import { randomBytes } from 'node:crypto';
import { and, asc, eq } from 'drizzle-orm';

import type { Db } from '@/db';
import { branches, diningTables, roles, userBranches, userRoles, users } from '@/db/schema';
import { assertCan, assertBranchAccess, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';
import { displayPath, pickupPath, tablePath } from '@/lib/short-link';

/**
 * The screens and codes a branch runs on: each cashier's customer display, the
 * branch pickup screen, and every table's ordering code.
 *
 * One place reads them, one place rotates them. A token is a key - to a counter's
 * activity, to a table's ordering - so rotating is a deliberate action that is
 * written to the audit log, and the token itself is never copied into the log.
 */

export type ScreenTokenKind = 'display' | 'table' | 'kiosk';

/** What a row is: the three token kinds, plus the public shop page. */
export type ScreenEntryKind = ScreenTokenKind | 'shop';

export interface ScreenEntry {
  readonly kind: ScreenEntryKind;
  readonly id: string;
  readonly label: string;
  readonly detail: string;
  readonly path: string;
}

export interface BranchScreens {
  readonly branchId: string;
  readonly branchName: string;
  readonly pickup: ScreenEntry | null;
  /** The branch's page on the customer site: no token, just the branch. */
  readonly shop: ScreenEntry;
  readonly displays: ScreenEntry[];
  readonly tables: ScreenEntry[];
}

function token(): string {
  return randomBytes(16).toString('base64url');
}

export async function listScreens(db: Db, actor: SessionActor): Promise<BranchScreens[]> {
  assertCan(actor, 'admin:manage');
  const tenantId = resolveTenantScope(actor, actor.tenantId);

  const branchRows = await db
    .select({ id: branches.id, name: branches.name, code: branches.code, kioskToken: branches.kioskToken })
    .from(branches)
    .where(and(eq(branches.tenantId, tenantId), eq(branches.isActive, true)))
    .orderBy(asc(branches.name));

  const tableRows = await db
    .select({
      id: diningTables.id,
      branchId: diningTables.branchId,
      tableNumber: diningTables.tableNumber,
      zone: diningTables.zone,
      qrToken: diningTables.qrToken,
    })
    .from(diningTables)
    .where(eq(diningTables.tenantId, tenantId))
    .orderBy(asc(diningTables.tableNumber));

  // A display belongs to a cashier, so the list is the cashiers of each branch.
  const displayRows = await db
    .select({
      userId: users.id,
      fullName: users.fullName,
      email: users.email,
      displayToken: users.displayToken,
      branchId: userBranches.branchId,
    })
    .from(users)
    .innerJoin(userBranches, eq(userBranches.userId, users.id))
    .innerJoin(userRoles, eq(userRoles.userId, users.id))
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(and(eq(users.tenantId, tenantId), eq(users.isActive, true), eq(roles.code, 'CASHIER')))
    .orderBy(asc(users.fullName));

  return branchRows.map((branch) => ({
    branchId: branch.id,
    branchName: branch.name,
    shop: {
      kind: 'shop' as const,
      id: branch.id,
      label: 'موقع العميل',
      detail: branch.name,
      path: `/shop/${branch.id}`,
    },
    pickup: branch.kioskToken
      ? {
          kind: 'kiosk' as const,
          id: branch.id,
          label: 'شاشة الاستلام',
          detail: branch.name,
          path: pickupPath(branch.kioskToken),
        }
      : null,
    displays: displayRows
      .filter((row): row is typeof row & { displayToken: string } => row.branchId === branch.id && Boolean(row.displayToken))
      .map((row) => ({
        kind: 'display' as const,
        id: row.userId,
        label: row.fullName,
        detail: row.email,
        path: displayPath(row.displayToken),
      })),
    tables: tableRows
      .filter((row) => row.branchId === branch.id)
      .map((row) => ({
        kind: 'table' as const,
        id: row.id,
        label: row.tableNumber,
        detail: row.zone ?? '',
        path: tablePath({ code: branch.code, name: branch.name, id: branch.id }, row.tableNumber),
      })),
  }));
}

/**
 * Replaces one token. The old link stops working immediately, which is the point:
 * a screen or a printed code that was shared by mistake is cut off here.
 */
export async function rotateScreenToken(
  db: Db,
  params: { actor: SessionActor; kind: ScreenTokenKind; id: string },
): Promise<{ token: string }> {
  assertCan(params.actor, 'admin:manage');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const fresh = token();

  if (params.kind === 'display') {
    const rows = await db
      .select({ id: users.id, branchId: userBranches.branchId })
      .from(users)
      .leftJoin(userBranches, eq(userBranches.userId, users.id))
      .where(and(eq(users.id, params.id), eq(users.tenantId, tenantId)))
      .limit(1);
    const target = rows[0];
    if (!target) throw errors.notFound('No such person.');
    if (target.branchId) assertBranchAccess(params.actor, tenantId, target.branchId);
    await db.update(users).set({ displayToken: fresh, updatedAt: new Date() }).where(eq(users.id, params.id));
  } else if (params.kind === 'table') {
    const rows = await db
      .select({ id: diningTables.id, branchId: diningTables.branchId })
      .from(diningTables)
      .where(and(eq(diningTables.id, params.id), eq(diningTables.tenantId, tenantId)))
      .limit(1);
    const target = rows[0];
    if (!target) throw errors.notFound('No such table.');
    assertBranchAccess(params.actor, tenantId, target.branchId);
    await db.update(diningTables).set({ qrToken: fresh }).where(eq(diningTables.id, params.id));
  } else {
    const rows = await db
      .select({ id: branches.id })
      .from(branches)
      .where(and(eq(branches.id, params.id), eq(branches.tenantId, tenantId)))
      .limit(1);
    if (!rows[0]) throw errors.notFound('No such branch.');
    assertBranchAccess(params.actor, tenantId, params.id);
    await db.update(branches).set({ kioskToken: fresh, updatedAt: new Date() }).where(eq(branches.id, params.id));
  }

  await writeAuditLog(db, {
    tenantId,
    branchId: null,
    actorUserId: params.actor.userId,
    actorRole: params.actor.roles.map((role) => role.code).join(','),
    action: 'screen.rotate',
    entityType: params.kind,
    entityId: params.id,
    // The new value is a secret: the log records that it changed, not what to.
    after: { rotated: true },
  });

  return { token: fresh };
}
