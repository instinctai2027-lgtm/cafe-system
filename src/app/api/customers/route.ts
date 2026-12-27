import { z } from 'zod';
import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { createCustomer, findByBarcode, searchCustomers } from '@/server/services/customers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Customer lookup and creation, used by the cashier screen.
 *
 * The cashier types a phone number (or scans a barcode) and has to see the right
 * person immediately; this endpoint is that lookup. Creation is here too, because
 * a new customer at the counter must not need an admin.
 */

const createSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    phone: z.string().trim().min(6).max(32),
  })
  .strict();

export const GET = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const url = new URL(request.url);

  const barcode = url.searchParams.get('barcode');
  if (barcode) {
    const customer = await findByBarcode(db, { actor, barcode });
    return jsonOk({ customers: [customer] });
  }

  const query = url.searchParams.get('q') ?? '';
  const customers = await searchCustomers(db, { actor, query });
  return jsonOk({ customers });
});

export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(createSchema, await readJson(request));
  const customer = await createCustomer(db, { actor, name: input.name, phone: input.phone });
  return jsonOk({ customer });
});
