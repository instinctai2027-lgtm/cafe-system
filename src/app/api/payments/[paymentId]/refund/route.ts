import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { refundPayment } from '@/server/services/payments';
import { clientIp, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { refundPaymentSchema } from '@/server/validation/payments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Refund part or all of one payment.
 *
 * A refund is a manager's act: the schema requires a PIN, and the service checks
 * it before it writes anything. The refund row carries the original payment's
 * method and shift, so a cash refund comes out of the drawer it was paid into.
 */
export const POST = route(async (request: Request, context: { params: Promise<{ paymentId: string }> }) => {
  const { paymentId } = await context.params;
  const input = parseBody(refundPaymentSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const result = await refundPayment(db, {
    actor,
    paymentId,
    input,
    idempotencyKey: request.headers.get('idempotency-key')?.trim().slice(0, 64) || null,
    meta: { ip: clientIp(request), userAgent: request.headers.get('user-agent') },
  });
  return jsonOk({ payment: result.payment, refundedMinor: result.refundedMinor }, { status: 201 });
});
