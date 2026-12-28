import { z } from 'zod';
import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { acknowledgeCall, callManager, listManagerCalls } from '@/server/services/manager-calls';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const callSchema = z
  .object({
    branchId: z.string().uuid(),
    note: z.string().trim().max(200).nullable().optional(),
  })
  .strict();

const ackSchema = z.object({ callId: z.string().uuid() }).strict();

/** Open calls for the person answering them; empty for everybody else. */
export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const url = new URL(request.url);
  const branchId = url.searchParams.get('branch') ?? undefined;
  return jsonOk({ calls: await listManagerCalls(db, { actor, branchId }) });
});

export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(callSchema, await readJson(request));
  const result = await callManager(db, { actor, branchId: input.branchId, note: input.note ?? null });
  // A tap while the call is still waiting returns the same call, not an error:
  // the screen says "already raised" and the manager sees one card.
  return jsonOk({ call: result.call, already: result.already });
});

export const PATCH = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(ackSchema, await readJson(request));
  const call = await acknowledgeCall(db, { actor, callId: input.callId });
  return jsonOk({ call });
});
