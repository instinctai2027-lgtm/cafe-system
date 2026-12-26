import { getDb } from '@/db';
import { getDisplayView } from '@/server/services/display';
import { resolveDisplayByToken } from '@/server/services/table-context';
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
  const token = url.searchParams.get('token') ?? '';
  const db = getDb();

  const screen = await resolveDisplayByToken(db, token).catch(() => null);
  if (!screen) throw errors.forbidden('This screen is not linked to a cashier.');

  const view = await getDisplayView(db, {
    tenantId: screen.tenantId,
    branchId: screen.branchId,
    userId: screen.userId,
  });
  return jsonOk(view);
});
