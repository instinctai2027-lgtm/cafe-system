import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { listAuditLog } from '@/server/services/audit-read';
import { jsonOk, route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async (request: Request) => {
  const url = new URL(request.url);
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const rows = await listAuditLog(db, {
    actor,
    branchId: url.searchParams.get('branchId'),
    limit: url.searchParams.get('limit') ? Number.parseInt(url.searchParams.get('limit')!, 10) : 50,
  });
  return jsonOk({ entries: rows });
});
