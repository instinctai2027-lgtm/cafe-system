import { and, eq, sql } from 'drizzle-orm';
import type { Database, Db } from '@/db';
import { branches, roles, sessions, userBranches, userRoles, users } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import { hashSecret } from '@/server/auth/password';
import { randomBytes } from 'node:crypto';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { writeAuditLog } from './audit';
import { withReadRetry } from '@/db/retry';

/**
 * People directory: who can sign in, with which role, at which branch.
 *
 * Read-only on purpose. Role and branch assignment changes the security surface
 * of the product, so it stays an explicit, audited operation rather than a
 * screen bolted on at the end of a phase.
 */
export interface UserDirectoryRow {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly isActive: boolean;
  readonly isPlatformAdmin: boolean;
  readonly roles: { code: string; branchName: string | null; branchId: string | null }[];
  readonly branches: string[];
  readonly branchIds: string[];
  /** Where this person's e-wallet and InstaPay money goes. */
  readonly walletNumber: string | null;
  readonly instapayHandle: string | null;
}

export async function listUserDirectory(
  db: Db,
  params: { actor: SessionActor; query?: string },
): Promise<UserDirectoryRow[]> {
  return withReadRetry(() => loadListUserDirectory(db, params));
}

async function loadListUserDirectory(
  db: Db,
  params: { actor: SessionActor; query?: string },
): Promise<UserDirectoryRow[]> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertCan(params.actor, 'admin:manage');

  const people = await db
    .select({
      id: users.id,
      email: users.email,
      fullName: users.fullName,
      isActive: users.isActive,
      isPlatformAdmin: users.isPlatformAdmin,
      walletNumber: users.walletNumber,
      instapayHandle: users.instapayHandle,
    })
    .from(users)
    .where(
      params.query && params.query.trim().length > 0
        ? and(
            eq(users.tenantId, tenantId),
            sql`(${users.fullName} ilike ${'%' + params.query.trim() + '%'} or ${users.email} ilike ${'%' + params.query.trim() + '%'})`,
          )
        : eq(users.tenantId, tenantId),
    )
    .orderBy(users.fullName);

  const roleRows = await db
    .select({
      userId: userRoles.userId,
      code: roles.code,
      branchName: branches.name,
      branchId: userRoles.branchId,
    })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .leftJoin(branches, eq(branches.id, userRoles.branchId))
    .where(eq(userRoles.tenantId, tenantId));

  const branchRows = await db
    .select({ userId: userBranches.userId, branchName: branches.name, branchId: userBranches.branchId })
    .from(userBranches)
    .innerJoin(branches, eq(branches.id, userBranches.branchId))
    .where(and(eq(userBranches.tenantId, tenantId)));

  return people.map((person) => ({
    ...person,
    roles: roleRows
      .filter((role) => role.userId === person.id)
      .map((role) => ({
        code: role.code as string,
        branchName: role.branchName ?? null,
        branchId: role.branchId ?? null,
      })),
    branches: branchRows.filter((branch) => branch.userId === person.id).map((branch) => branch.branchName),
    branchIds: branchRows.filter((branch) => branch.userId === person.id).map((branch) => branch.branchId),
  }));
}

/**
 * People management: create a person, change their role, deactivate them.
 *
 * These are the writes the read-only directory deliberately left out. Each one
 * runs in a transaction with an audit entry, so a permission change is always
 * attributable, and each refuses a role or branch the actor could not grant
 * themselves.
 */

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 10;

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Owners are equal; anyone who is one may make another. */
function isOwner(actor: SessionActor): boolean {
  return actor.isPlatformAdmin || actor.roles.some((role) => role.code === 'OWNER' || role.code === 'SUPER_ADMIN');
}

/**
 * The code in a cashier's display link.
 *
 * Long and random, like every other token in the app: a screen link is a key to
 * what a counter is doing, so it is not something anyone should be able to guess.
 */
export function newDisplayToken(): string {
  return `disp-${randomBytes(16).toString('base64url')}`;
}

async function resolveRoleId(db: Db, roleCode: string): Promise<string> {
  const rows = await db.select({ id: roles.id }).from(roles).where(eq(roles.code, roleCode as never)).limit(1);
  const role = rows[0];
  if (!role) throw errors.validation('Unknown role.');
  return role.id;
}

export interface CreatePersonInput {
  readonly actor: SessionActor;
  readonly email: string;
  readonly fullName: string;
  readonly password: string;
  readonly roleCode: string;
  readonly branchId: string | null;
  readonly pin?: string | null;
}

export async function createPerson(db: Database, input: CreatePersonInput): Promise<{ userId: string }> {
  assertCan(input.actor, 'admin:manage');
  const tenantId = resolveTenantScope(input.actor, input.actor.tenantId);

  const email = normalizeEmail(input.email);
  const fullName = input.fullName.trim();
  if (!EMAIL_SHAPE.test(email)) throw errors.validation('Enter a valid email address.');
  if (fullName.length < 2) throw errors.validation('Enter the person\u2019s full name.');
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw errors.validation(`Passwords need at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (input.pin !== undefined && input.pin !== null && !/^\d{4,6}$/.test(input.pin)) {
    throw errors.validation('An approval PIN is 4 to 6 digits.');
  }
  if (input.roleCode === 'SUPER_ADMIN') {
    throw errors.forbidden('Platform administrators are not created from a branch console.');
  }
  if (input.roleCode === 'OWNER' && !isOwner(input.actor)) {
    throw errors.forbidden('Only an owner can add another owner.');
  }
  if (input.branchId) assertBranchAccess(input.actor, tenantId, input.branchId);

  const roleId = await resolveRoleId(db, input.roleCode);
  const passwordHash = await hashSecret(input.password);
  const pinHash = input.pin ? await hashSecret(input.pin) : null;

  return db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: users.id })
      .from(users)
      .where(sql`lower(${users.email}) = ${email}`)
      .limit(1);
    if (existing[0]) throw errors.conflict('Someone already signs in with that email.');

    const inserted = await tx
      .insert(users)
      // Somebody else chose this password, so the account is asked to change it
      // the first time it signs in. A cashier also gets a display token here, so
      // their screen link exists before they ever sign in.
      .values({
        tenantId,
        email,
        fullName,
        passwordHash,
        pinHash,
        isActive: true,
        mustChangePassword: true,
        displayToken: input.roleCode === 'CASHIER' ? newDisplayToken() : null,
      })
      .returning({ id: users.id });
    const userId = inserted[0]!.id;

    await tx.insert(userRoles).values({ userId, roleId, tenantId, branchId: input.branchId ?? null });
    if (input.branchId) {
      await tx.insert(userBranches).values({ userId, branchId: input.branchId, tenantId }).onConflictDoNothing();
    }

    await writeAuditLog(tx, {
      tenantId,
      branchId: input.branchId ?? null,
      actorUserId: input.actor.userId,
      actorRole: input.actor.roles.map((role) => role.code).join(','),
      action: 'user.create',
      entityType: 'user',
      entityId: userId,
      after: { email, fullName, roleCode: input.roleCode, branchId: input.branchId ?? null },
    });

    return { userId };
  });
}

export async function setPersonRole(
  db: Database,
  params: { actor: SessionActor; userId: string; roleCode: string; branchId: string | null },
): Promise<{ userId: string }> {
  assertCan(params.actor, 'admin:manage');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  if (params.roleCode === 'SUPER_ADMIN') {
    throw errors.forbidden('Platform administrators are not assigned from a branch console.');
  }
  if (params.roleCode === 'OWNER' && !isOwner(params.actor)) {
    throw errors.forbidden('Only an owner can make someone else an owner.');
  }
  if (params.branchId) assertBranchAccess(params.actor, tenantId, params.branchId);

  const roleId = await resolveRoleId(db, params.roleCode);

  return db.transaction(async (tx) => {
    const target = await tx
      .select({ id: users.id, email: users.email })
      .from(users)
      .where(and(eq(users.id, params.userId), eq(users.tenantId, tenantId)))
      .limit(1);
    const person = target[0];
    if (!person) throw errors.notFound('Person not found.');

    const previous = await tx
      .select({ roleId: userRoles.roleId, branchId: userRoles.branchId })
      .from(userRoles)
      .where(and(eq(userRoles.userId, params.userId), eq(userRoles.tenantId, tenantId)));

    await tx.delete(userRoles).where(and(eq(userRoles.userId, params.userId), eq(userRoles.tenantId, tenantId)));
    await tx.insert(userRoles).values({
      userId: params.userId,
      roleId,
      tenantId,
      branchId: params.branchId ?? null,
    });
    // The role decides the reach: a tenant-wide role (branchId null) covers every
    // branch and needs no assignment rows, while a branch role replaces them with
    // the one branch it is pinned to. Leaving stale rows behind is what made a
    // manager look assigned to a branch they had been moved off.
    await tx.delete(userBranches).where(and(eq(userBranches.userId, params.userId), eq(userBranches.tenantId, tenantId)));
    if (params.branchId) {
      await tx.insert(userBranches).values({ userId: params.userId, branchId: params.branchId, tenantId });
    }

    await writeAuditLog(tx, {
      tenantId,
      branchId: params.branchId ?? null,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'user.role_change',
      entityType: 'user',
      entityId: params.userId,
      before: { roles: previous },
      after: { roleCode: params.roleCode, branchId: params.branchId ?? null },
    });

    return { userId: params.userId };
  });
}

export async function setPersonActive(
  db: Database,
  params: { actor: SessionActor; userId: string; isActive: boolean },
): Promise<{ userId: string; isActive: boolean }> {
  assertCan(params.actor, 'admin:manage');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  if (params.userId === params.actor.userId && !params.isActive) {
    throw errors.validation('You cannot deactivate your own account.');
  }

  return db.transaction(async (tx) => {
    const target = await tx
      .select({ id: users.id, isActive: users.isActive })
      .from(users)
      .where(and(eq(users.id, params.userId), eq(users.tenantId, tenantId)))
      .limit(1);
    const person = target[0];
    if (!person) throw errors.notFound('Person not found.');

    await tx
      .update(users)
      .set({ isActive: params.isActive, updatedAt: new Date() })
      .where(and(eq(users.id, params.userId), eq(users.tenantId, tenantId)));

    await writeAuditLog(tx, {
      tenantId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: params.isActive ? 'user.activate' : 'user.deactivate',
      entityType: 'user',
      entityId: params.userId,
      before: { isActive: person.isActive },
      after: { isActive: params.isActive },
    });

    return { userId: params.userId, isActive: params.isActive };
  });
}

/**
 * Reset a person's password or approval PIN.
 *
 * A manager has to be able to help someone who forgot theirs, so this replaces
 * the hash outright rather than asking for the old one. The old sessions are
 * dropped in the same transaction: a reset that left the person still signed in
 * somewhere would not be a reset.
 */
export async function resetPersonSecret(
  db: Database,
  params: { actor: SessionActor; userId: string; password?: string; pin?: string | null },
): Promise<{ userId: string; changed: ('password' | 'pin')[] }> {
  assertCan(params.actor, 'admin:manage');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);

  if (params.password === undefined && params.pin === undefined) {
    throw errors.validation('Nothing to change.');
  }
  if (params.password !== undefined && params.password.length < MIN_PASSWORD_LENGTH) {
    throw errors.validation(`Passwords need at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (params.pin !== undefined && params.pin !== null && !/^\d{4,6}$/.test(params.pin)) {
    throw errors.validation('An approval PIN is 4 to 6 digits.');
  }

  const passwordHash = params.password === undefined ? undefined : await hashSecret(params.password);
  const pinHash = params.pin === undefined ? undefined : params.pin === null ? null : await hashSecret(params.pin);

  return db.transaction(async (tx) => {
    const target = await tx
      .select({ id: users.id, isPlatformAdmin: users.isPlatformAdmin })
      .from(users)
      .where(and(eq(users.id, params.userId), eq(users.tenantId, tenantId)))
      .limit(1);
    const person = target[0];
    if (!person) throw errors.notFound('Person not found.');
    if (person.isPlatformAdmin) throw errors.forbidden('Platform administrators are managed elsewhere.');

    /**
     * Nobody resets the owner's PIN except the owner.
     *
     * A manager holds admin:manage, which is what the staff screen needs. That
     * must not reach the account whose PIN approves refunds: a manager who could
     * set the owner's PIN could approve their own refunds with it, and the audit
     * trail would name the owner. A manager who has genuinely lost the owner's
     * access goes through the platform administrator, not the staff screen.
     */
    const targetRoles = await tx
      .select({ code: roles.code })
      .from(userRoles)
      .innerJoin(roles, eq(roles.id, userRoles.roleId))
      .where(eq(userRoles.userId, params.userId));
    const targetIsOwner = targetRoles.some((row) => row.code === 'OWNER');
    const actorIsOwner = params.actor.roles.some((role) => role.code === 'OWNER');
    if (targetIsOwner && !actorIsOwner) {
      throw errors.forbidden("Only an owner can reset the owner's sign-in or PIN.");
    }

    await tx
      .update(users)
      .set({
        // A password a manager chose is a password its owner did not: they are
        // sent to choose their own before they can work. A PIN is not a login.
        ...(passwordHash === undefined ? {} : { passwordHash, mustChangePassword: true }),
        ...(pinHash === undefined ? {} : { pinHash }),
        updatedAt: new Date(),
      })
      .where(and(eq(users.id, params.userId), eq(users.tenantId, tenantId)));

    await tx.delete(sessions).where(eq(sessions.userId, params.userId));

    const changed: ('password' | 'pin')[] = [];
    if (passwordHash !== undefined) changed.push('password');
    if (pinHash !== undefined) changed.push('pin');

    await writeAuditLog(tx, {
      tenantId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'user.secret_reset',
      entityType: 'user',
      entityId: params.userId,
      after: { changed },
    });

    return { userId: params.userId, changed };
  });
}

/**
 * Where this person's e-wallet and InstaPay money should go.
 *
 * The money reaches the cashier who took the order, not the branch, so these are
 * the details the customer display shows while that cashier takes the payment.
 * Changing them is recorded with the before and after, because a wrong number
 * sends a customer's money to the wrong place.
 */
export async function setPaymentDetails(
  db: Database,
  params: {
    actor: SessionActor;
    userId: string;
    walletNumber?: string | null;
    instapayHandle?: string | null;
  },
): Promise<{ userId: string }> {
  assertCan(params.actor, 'admin:manage');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);

  return db.transaction(async (tx) => {
    const rows = await tx
      .select({ id: users.id, walletNumber: users.walletNumber, instapayHandle: users.instapayHandle })
      .from(users)
      .where(and(eq(users.id, params.userId), eq(users.tenantId, tenantId)))
      .limit(1);
    const person = rows[0];
    if (!person) throw errors.notFound('Person not found.');

    const patch: Partial<typeof users.$inferInsert> = { updatedAt: new Date() };
    if (params.walletNumber !== undefined) patch.walletNumber = params.walletNumber?.trim() || null;
    if (params.instapayHandle !== undefined) patch.instapayHandle = params.instapayHandle?.trim() || null;

    await tx.update(users).set(patch).where(eq(users.id, params.userId));

    await writeAuditLog(tx, {
      tenantId,
      actorUserId: params.actor.userId,
      actorRole: params.actor.roles.map((role) => role.code).join(','),
      action: 'user.payment_details_updated',
      entityType: 'user',
      entityId: params.userId,
      before: { walletNumber: person.walletNumber, instapayHandle: person.instapayHandle },
      after: patch,
    });
    return { userId: params.userId };
  });
}
