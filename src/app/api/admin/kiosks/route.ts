import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { enrollKiosk, listKiosks } from '@/server/services/kiosk-devices';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const enrollSchema = z
  .object({
    branchId: z.string().uuid(),
    label: z.string().trim().min(2).max(80),
    expiresAt: z.string().datetime().nullable().optional(),
  })
  .strict();

/**
 * The kiosks of a branch.
 *
 * Listing never returns a credential: only a prefix, so a person can match a row
 * to a tablet without the secret being readable from the screen or the network.
 * Enrolling returns the credential exactly once, for it to be written onto the
 * device.
 */
export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const url = new URL(request.url);
  const branchId = url.searchParams.get('branchId') ?? '';
  const devices = await listKiosks(db, { actor, branchId });
  return jsonOk({ devices });
});

export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(enrollSchema, await readJson(request));
  const enrolled = await enrollKiosk(db, {
    actor,
    branchId: input.branchId,
    label: input.label,
    expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
  });
  return jsonOk(enrolled, { status: 201 });
});
