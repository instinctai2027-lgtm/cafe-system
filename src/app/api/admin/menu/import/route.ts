import { getDb } from '@/db';
import { requireActorFromRequest } from '@/server/auth/actor';
import { clientMeta, jsonOk, parseBody, readJson, route } from '@/server/http/api';
import { importMenu, previewMenuImport } from '@/server/services/menu-import';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const bodySchema = z
  .object({
    csv: z.string().min(1).max(200_000),
    /**
     * False or missing means "show me": the same file is read and checked, and
     * nothing is written. The screen previews first and sends confirm: true only
     * after the owner has seen the list.
     */
    confirm: z.boolean().optional(),
  })
  .strict();

/**
 * The menu import.
 *
 * The owner pastes or uploads a CSV, sees exactly which items and prices it will
 * create, and only then confirms. A file with a row that cannot be read is
 * refused whole, so the menu is never half imported.
 */
export const POST = route(async (request: Request) => {
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const input = parseBody(bodySchema, await readJson(request));

  if (!input.confirm) {
    const preview = await previewMenuImport(db, { actor, csv: input.csv });
    return jsonOk({ preview });
  }

  const result = await importMenu(db, { actor, csv: input.csv });
  return jsonOk({ result, meta: clientMeta(request) });
});
