import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { getDb } from '@/db';
import { resolveSession, SESSION_COOKIE, type SessionActor } from './session';
import { applyPlatformScope } from './platform-scope';
import { hasPermission, type Permission } from './permissions';

/**
 * Session access for server components.
 *
 * Same validation as the API routes - the cookie is only a pointer, the
 * database decides - but redirects instead of returning 401.
 */
export async function getPageActor(): Promise<SessionActor | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const actor = await resolveSession(getDb(), token);
  if (!actor) return null;
  // A platform administrator works on one organisation at a time; the choice
  // comes from the selector, never from the request.
  return applyPlatformScope(actor);
}

export async function requirePageActor(): Promise<SessionActor> {
  const actor = await getPageActor();
  if (!actor) redirect('/login');
  return actor;
}

export async function requirePagePermission(permission: Permission): Promise<SessionActor> {
  const actor = await requirePageActor();
  if (!hasPermission(actor, permission)) redirect('/');
  return actor;
}
