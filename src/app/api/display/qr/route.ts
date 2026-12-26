import { eq } from 'drizzle-orm';

import { getDb } from '@/db';
import { users } from '@/db/schema';
import { requireActorFromRequest } from '@/server/auth/actor';
import { getBrandLogo, qrWithBrand } from '@/server/services/brand';
import { errors } from '@/server/errors';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The QR for this cashier's own customer screen.
 *
 * Only ever the caller's own token: a cashier can pair the screen at their till,
 * and cannot pull anyone else's link. The code is drawn with the cafe's mark
 * inside it, like the printed cards.
 */
export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);

  const rows = await db
    .select({ token: users.displayToken, name: users.fullName })
    .from(users)
    .where(eq(users.id, actor.userId))
    .limit(1);

  const token = rows[0]?.token;
  if (!token) throw errors.notFound('This account has no customer screen yet.');

  const url = new URL(request.url);
  const proto = request.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '');
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? url.host;
  const link = `${proto}://${host}/display/${token}`;

  const logo = actor.tenantId ? await getBrandLogo(db, actor.tenantId) : null;
  const svg = qrWithBrand(link, { logo, fallbackText: (rows[0]?.name ?? 'C').slice(0, 1) });

  return jsonOk({ url: link, svg, name: rows[0]?.name ?? '' });
});
