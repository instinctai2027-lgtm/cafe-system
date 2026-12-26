import { getDb } from '@/db';
import { getDisplayView } from '@/server/services/display';
import { resolveBranchByKioskToken } from '@/server/services/table-context';
import { jsonOk, route } from '@/server/http/api';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * What the customer-facing screen shows.
 *
 * A device holding the branch's kiosk token only: the same token the pickup
 * screen uses, so a screen can be paired by giving it one link.
 */
export const GET = route(async (request: Request) => {
  const url = new URL(request.url);
  const kioskToken = url.searchParams.get('kiosk') ?? '';
  const db = getDb();

  const branch = await resolveBranchByKioskToken(db, kioskToken).catch(() => null);
  if (!branch) throw errors.forbidden('This screen is not linked to a branch.');

  const view = await getDisplayView(db, { tenantId: branch.tenantId, branchId: branch.id });
  return jsonOk(view);
});
