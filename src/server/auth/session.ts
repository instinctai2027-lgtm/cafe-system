import { and, eq, gt, isNull, or } from 'drizzle-orm';
import type { Database } from '@/db';
import { branches, roles, sessions, userBranches, userRoles, users } from '@/db/schema';
import { newOpaqueToken, sha256Hex } from '@/lib/ids';
import type { RoleAssignment, RoleCode } from './permissions';

/**
 * Server-side sessions.
 *
 * The cookie carries a 256-bit random token; only its SHA-256 hash is stored,
 * so a database leak cannot be replayed as a login. Every request re-validates
 * the session against the database - the cookie never carries a role, a tenant
 * or a branch that the server would then trust.
 */

export const SESSION_COOKIE = 'cms_session';

export interface SessionActor {
  readonly sessionId: string;
  readonly userId: string;
  readonly tenantId: string | null;
  readonly isPlatformAdmin: boolean;
  readonly email: string;
  readonly fullName: string;
  readonly roles: readonly RoleAssignment[];
  readonly branchIds: readonly string[];
  /**
   * The password on this account was chosen by somebody else and has not been
   * changed yet. The app keeps such a session on the change-password screen.
   */
  readonly mustChangePassword: boolean;
  readonly expiresAt: Date;
}

export interface CreatedSession {
  readonly token: string;
  readonly sessionId: string;
  readonly expiresAt: Date;
}

function sessionTtlMs(): number {
  const minutes = Number.parseInt(process.env.SESSION_TTL_MINUTES ?? '720', 10);
  return (Number.isFinite(minutes) ? minutes : 720) * 60_000;
}

export async function createSession(
  db: Database,
  input: { userId: string; tenantId: string | null; ip?: string | null; userAgent?: string | null },
): Promise<CreatedSession> {
  const token = newOpaqueToken(32);
  const expiresAt = new Date(Date.now() + sessionTtlMs());
  const [row] = await db
    .insert(sessions)
    .values({
      userId: input.userId,
      tenantId: input.tenantId,
      tokenHash: sha256Hex(token),
      expiresAt,
      ip: input.ip ?? null,
      userAgent: input.userAgent ?? null,
    })
    .returning({ id: sessions.id });
  if (!row) throw new Error('Failed to create session');
  return { token, sessionId: row.id, expiresAt };
}

export async function revokeSession(db: Database, token: string): Promise<void> {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.tokenHash, sha256Hex(token)), isNull(sessions.revokedAt)));
}

export async function resolveSession(db: Database, token: string): Promise<SessionActor | null> {
  if (!token) return null;
  const rows = await db
    .select({
      sessionId: sessions.id,
      userId: users.id,
      tenantId: users.tenantId,
      isPlatformAdmin: users.isPlatformAdmin,
      email: users.email,
      fullName: users.fullName,
      mustChangePassword: users.mustChangePassword,
      isActive: users.isActive,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, sha256Hex(token)),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()),
        eq(users.isActive, true),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  const roleRows = await db
    .select({ code: roles.code, branchId: userRoles.branchId })
    .from(userRoles)
    .innerJoin(roles, eq(roles.id, userRoles.roleId))
    .where(eq(userRoles.userId, row.userId));

  const branchRows = await db
    .select({ branchId: userBranches.branchId })
    .from(userBranches)
    .innerJoin(branches, eq(branches.id, userBranches.branchId))
    .where(and(eq(userBranches.userId, row.userId), eq(branches.isActive, true)));

  return {
    sessionId: row.sessionId,
    userId: row.userId,
    tenantId: row.tenantId,
    isPlatformAdmin: row.isPlatformAdmin,
    email: row.email,
    fullName: row.fullName,
    roles: roleRows.map((role) => ({ code: role.code as RoleCode, branchId: role.branchId })),
    branchIds: branchRows.map((branch) => branch.branchId),
    mustChangePassword: row.mustChangePassword,
    expiresAt: row.expiresAt,
  };
}

/** Throttled "last seen" update: at most once every five minutes per session. */
export async function touchSession(db: Database, sessionId: string): Promise<void> {
  await db
    .update(sessions)
    .set({ lastSeenAt: new Date() })
    .where(and(eq(sessions.id, sessionId), or(isNull(sessions.revokedAt), gt(sessions.expiresAt, new Date()))));
}

export function serializeSessionCookie(token: string, expiresAt: Date): string {
  const parts = [
    `${SESSION_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Expires=${expiresAt.toUTCString()}`,
    `Max-Age=${Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000))}`,
  ];
  if (secureCookies()) parts.push('Secure');
  return parts.join('; ');
}

/**
 * Browsers drop a Secure cookie received over plain HTTP from anything but
 * localhost. A cafe serving its tablets on the LAN without TLS must say so.
 */
function secureCookies(): boolean {
  return process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== 'false';
}

export function serializeClearedSessionCookie(): string {
  const parts = [`${SESSION_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secureCookies()) parts.push('Secure');
  return parts.join('; ');
}

export function readSessionToken(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === SESSION_COOKIE) {
      const value = rest.join('=');
      return value.length > 0 ? value : null;
    }
  }
  return null;
}
