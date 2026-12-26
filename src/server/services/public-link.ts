import { eq } from 'drizzle-orm';
import type { Db } from '@/db';
import { organizations } from '@/db/schema';
import { assertCan } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';

/**
 * The address customers reach this cafe on from outside.
 *
 * The shop runs on its own network, so a customer's phone cannot reach the till's
 * private address. When a tunnel (ngrok) or a public name is in use, its address
 * lives here: one setting, read by the table codes, the printed receipts and the
 * screens page. Nothing about taking an order, printing or the kitchen depends on
 * it - only the codes a customer scans from outside.
 */
export interface PublicLink {
  readonly stored: string | null;
  readonly live: string | null;
  readonly effective: string | null;
  readonly stale: boolean;
}

export async function readPublicLink(db: Db, tenantId: string): Promise<PublicLink> {
  const rows = await db
    .select({ stored: organizations.publicBaseUrl })
    .from(organizations)
    .where(eq(organizations.id, tenantId))
    .limit(1);
  const stored = rows[0]?.stored?.trim().replace(/\/+$/, '') || null;

  // ngrok exposes its own tunnels on localhost; reading it means the owner never
  // has to copy a changing address by hand.
  let live: string | null = null;
  try {
    const response = await fetch('http://127.0.0.1:4040/api/tunnels', {
      signal: AbortSignal.timeout(1500),
      cache: 'no-store',
    });
    if (response.ok) {
      const payload = (await response.json()) as { tunnels?: { public_url?: string; proto?: string }[] };
      const https = payload.tunnels?.find((tunnel) => tunnel.proto === 'https') ?? payload.tunnels?.[0];
      live = https?.public_url?.trim().replace(/\/+$/, '') || null;
    }
  } catch {
    // No tunnel running, or not reachable from this process: not an error.
  }

  return {
    stored,
    live,
    effective: stored ?? live ?? null,
    stale: Boolean(stored && live && stored !== live),
  };
}

export async function setPublicLink(
  db: Db,
  params: { actor: SessionActor; url: string | null },
): Promise<PublicLink> {
  assertCan(params.actor, 'admin:manage');
  const tenantId = params.actor.tenantId;
  if (!tenantId) throw errors.forbidden('Pick an organisation first.');

  const cleaned = params.url?.trim().replace(/\/+$/, '') || null;
  if (cleaned && !/^https?:\/\/[^\s]+$/i.test(cleaned)) {
    throw errors.validation('The address must start with http:// or https://', [
      { field: 'url', message: 'Invalid address' },
    ]);
  }

  await db.update(organizations).set({ publicBaseUrl: cleaned }).where(eq(organizations.id, tenantId));
  return readPublicLink(db, tenantId);
}
