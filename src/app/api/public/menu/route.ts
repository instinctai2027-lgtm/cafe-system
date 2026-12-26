import { getDb } from '@/db';
import { getBranchMenu } from '@/server/services/menu';
import { resolveBranchByKioskToken, resolveTableByQrToken } from '@/server/services/table-context';
import { clientIp, jsonOk, route } from '@/server/http/api';
import { RATE_LIMITS, enforceRateLimit, publicRateLimitBucket } from '@/server/http/rate-limit';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Menu for a QR table or a kiosk, resolved from its opaque token. */
export const GET = route(async (request: Request) => {
  const url = new URL(request.url);
  const qrToken = url.searchParams.get('qrToken');
  const kioskToken = url.searchParams.get('kioskToken');
  const db = getDb();

  for (const bucket of publicRateLimitBucket('menu', clientIp(request), qrToken ?? kioskToken ?? null)) {
    await enforceRateLimit(bucket, RATE_LIMITS.publicMenu, db);
  }

  let branchId: string;
  let tenantId: string;
  let tableId: string | null = null;
  let tableNumber: string | null = null;

  if (qrToken) {
    const context = await resolveTableByQrToken(db, qrToken);
    branchId = context.branch.id;
    tenantId = context.branch.tenantId;
    tableId = context.tableId;
    tableNumber = context.tableNumber;
  } else if (kioskToken) {
    const branch = await resolveBranchByKioskToken(db, kioskToken);
    branchId = branch.id;
    tenantId = branch.tenantId;
  } else {
    throw errors.validation('A table or kiosk code is required.', [
      { field: 'qrToken', message: 'Missing code' },
    ]);
  }

  const menu = await getBranchMenu(db, { tenantId, branchId });
  return jsonOk({ ...menu, tableId, tableNumber });
});
