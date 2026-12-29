import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { revokeKiosk, rotateKiosk } from '@/server/services/kiosk-devices';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z
  .object({
    action: z.enum(['rotate', 'revoke']),
    reason: z.string().trim().min(3).max(280).optional(),
  })
  .strict();

/**
 * Rotating or revoking one kiosk.
 *
 * Both take effect on the device's next request: the credential is checked
 * against the row on every order, so there is nothing cached to expire.
 */
export const POST = route(
  async (request: Request, context: { params: Promise<{ kioskId: string }> }) => {
    const { kioskId } = await context.params;
    const db = getDb();
    const actor = await requireActorFromRequest(db, request);
    const input = parseBody(bodySchema, await readJson(request));

    if (input.action === 'rotate') {
      const rotated = await rotateKiosk(db, { actor, kioskId });
      return jsonOk(rotated);
    }

    const device = await revokeKiosk(db, {
      actor,
      kioskId,
      reason: input.reason ?? '',
    });
    return jsonOk({ device });
  },
);
