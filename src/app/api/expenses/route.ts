import { getDb } from '@/db';
import { requireActorFromRequest, resolveTenantScope } from '@/server/auth/actor';
import { createExpense, EXPENSE_CATEGORIES, listExpenses } from '@/server/services/expenses';
import { jsonOk, route } from '@/server/http/api';
import { errors } from '@/server/errors';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = route(async (request: Request) => {
  const url = new URL(request.url);
  const branchId = url.searchParams.get('branchId');
  if (!branchId) {
    throw errors.validation('branchId is required.', [{ field: 'branchId', message: 'Missing' }]);
  }
  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  resolveTenantScope(actor, actor.tenantId);
  const from = new Date(url.searchParams.get('from') ?? Date.now() - 30 * 86_400_000);
  const to = new Date(url.searchParams.get('to') ?? Date.now());
  return jsonOk({ expenses: await listExpenses(db, { actor, branchId, from, to }) });
});

export const POST = route(async (request: Request) => {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) throw errors.validation('Send a JSON body.', [{ field: 'body', message: 'Missing' }]);

  const db = getDb();
  const actor = await requireActorFromRequest(db, request);
  const branchId = String(body.branchId ?? '');
  if (!branchId) throw errors.validation('branchId is required.', [{ field: 'branchId', message: 'Missing' }]);

  const category = String(body.category ?? 'OPERATING');
  const expense = await createExpense(db, {
    actor,
    branchId,
    category: (EXPENSE_CATEGORIES as readonly string[]).includes(category)
      ? (category as (typeof EXPENSE_CATEGORIES)[number])
      : 'OTHER',
    description: String(body.description ?? ''),
    amountMinor: Number(body.amountMinor ?? 0),
    spentAt: body.spentAt ? new Date(String(body.spentAt)) : undefined,
    paidVia: body.paidVia ? String(body.paidVia) : undefined,
    receiptRef: body.receiptRef ? String(body.receiptRef) : undefined,
    isOwnerDraw: body.isOwnerDraw === true,
  });
  return jsonOk(expense, { status: 201 });
});
