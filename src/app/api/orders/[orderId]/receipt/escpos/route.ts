import { and, eq } from 'drizzle-orm';
import { getDb } from '@/db';
import { branches } from '@/db/schema';
import { requireActorFromRequest } from '@/server/auth/actor';
import { loadOrderView } from '@/server/services/order-view';
import { encodeReceipt } from '@/server/printing/escpos';
import { errors } from '@/server/errors';
import { route } from '@/server/http/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * ESC/POS bytes for one receipt, for a local print agent to hand to a printer.
 * The browser path (`/cashier` → print) stays the default; this is the optional
 * hardware integration, and it is a download rather than a device write because a
 * serverless function cannot own a printer connection.
 */
export const GET = route(async (request: Request, context: { params: Promise<{ orderId: string }> }) => {
  const { orderId } = await context.params;
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);

  const view = await loadOrderView(db, actor.tenantId ?? '', orderId);
  if (!view) throw errors.notFound('Order not found.');

  const branch = (
    await db
      .select({ currency: branches.currency, header: branches.receiptHeader, footer: branches.receiptFooter, name: branches.name })
      .from(branches)
      .where(and(eq(branches.id, view.branchId), eq(branches.tenantId, view.tenantId)))
      .limit(1)
  )[0];

  const bytes = encodeReceipt(view, branch?.currency ?? 'EGP', {
    header: branch?.header ?? branch?.name ?? null,
    footer: branch?.footer ?? null,
  });

  return new Response(new Uint8Array(bytes).buffer as ArrayBuffer, {
    status: 200,
    headers: {
      'content-type': 'application/octet-stream',
      'content-disposition': `attachment; filename="receipt-${view.orderNumber}.bin"`,
      'cache-control': 'no-store',
    },
  });
});
