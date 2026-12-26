import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { createPerson, listUserDirectory } from '@/server/services/users-admin';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createSchema = z
  .object({
    email: z.string().email(),
    fullName: z.string().min(2),
    password: z.string().min(10),
    // OWNER is allowed here because the service enforces who may grant it: only
    // an existing owner or a platform administrator. Without it the screen showed
    // the option and the server refused it.
    roleCode: z.enum(['OWNER', 'BRANCH_MANAGER', 'CASHIER', 'WAITER', 'BARISTA']),
    branchId: z.string().uuid().nullable(),
    pin: z.string().regex(/^\d{4,6}$/).nullable().optional(),
  })
  .strict();

export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  return jsonOk({ people: await listUserDirectory(db, { actor }) });
});

export const POST = route(async (request: Request) => {
  const input = parseBody(createSchema, await readJson(request));
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const result = await createPerson(db, { actor, ...input, pin: input.pin ?? null });
  return jsonOk(result, { status: 201 });
});
