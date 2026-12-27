import { and, desc, eq, gte, lte, ne, sql } from 'drizzle-orm';
import type { Db } from '@/db';
import { expenses, orders } from '@/db/schema';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';

/**
 * Money spent, and what is left of the money taken.
 *
 * Two rules shape this:
 *
 * - A drawing is not an expense. Money the owner takes out of the business is a
 *   different fact from rent, and mixing them makes a profitable month look like a
 *   loss. Drawings are kept and reported separately.
 * - The profit figure says what it does not know. Item cost is not recorded at the
 *   moment of sale yet, so the number here is sales minus recorded expenses, and the
 *   screen says so instead of implying a full margin.
 */
export const EXPENSE_CATEGORIES = [
  'OPERATING',
  'PURCHASES',
  'SALARIES',
  'RENT',
  'UTILITIES',
  'MAINTENANCE',
  'MARKETING',
  'OTHER',
] as const;

export type ExpenseCategoryValue = (typeof EXPENSE_CATEGORIES)[number];

export interface ExpenseRow {
  readonly id: string;
  readonly category: ExpenseCategoryValue;
  readonly description: string;
  readonly amountMinor: number;
  readonly currency: string;
  readonly spentAt: string;
  readonly paidVia: string | null;
  readonly receiptRef: string | null;
  readonly isOwnerDraw: boolean;
}

export async function listExpenses(
  db: Db,
  params: { actor: SessionActor; branchId: string; from: Date; to: Date; limit?: number },
): Promise<ExpenseRow[]> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'expense:read', params.branchId);

  const rows = await db
    .select({
      id: expenses.id,
      category: expenses.category,
      description: expenses.description,
      amountMinor: expenses.amountMinor,
      currency: expenses.currency,
      spentAt: expenses.spentAt,
      paidVia: expenses.paidVia,
      receiptRef: expenses.receiptRef,
      isOwnerDraw: expenses.isOwnerDraw,
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.tenantId, tenantId),
        eq(expenses.branchId, params.branchId),
        gte(expenses.spentAt, params.from),
        lte(expenses.spentAt, params.to),
      ),
    )
    .orderBy(desc(expenses.spentAt))
    .limit(Math.min(params.limit ?? 200, 500));

  return rows.map((row) => ({ ...row, spentAt: row.spentAt.toISOString() }));
}

export async function createExpense(
  db: Db,
  params: {
    actor: SessionActor;
    branchId: string;
    category: ExpenseCategoryValue;
    description: string;
    amountMinor: number;
    spentAt?: Date;
    paidVia?: string;
    receiptRef?: string;
    isOwnerDraw?: boolean;
    currency?: string;
  },
): Promise<{ id: string }> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'expense:manage', params.branchId);

  const description = params.description.trim();
  if (description.length < 2) {
    throw errors.validation('What was the money spent on?', [
      { field: 'description', message: 'Too short' },
    ]);
  }
  if (!Number.isInteger(params.amountMinor) || params.amountMinor <= 0) {
    throw errors.validation('The amount must be a positive whole number of piastres.', [
      { field: 'amountMinor', message: 'Invalid amount' },
    ]);
  }
  if (!EXPENSE_CATEGORIES.includes(params.category)) {
    throw errors.validation('Unknown expense category.', [{ field: 'category', message: 'Unknown' }]);
  }

  const inserted = await db
    .insert(expenses)
    .values({
      tenantId,
      branchId: params.branchId,
      category: params.category,
      description,
      amountMinor: params.amountMinor,
      currency: params.currency ?? 'EGP',
      spentAt: params.spentAt ?? new Date(),
      paidVia: params.paidVia?.trim() || null,
      receiptRef: params.receiptRef?.trim() || null,
      isOwnerDraw: params.isOwnerDraw ?? false,
      createdByUserId: params.actor.userId,
    })
    .returning({ id: expenses.id });

  const row = inserted[0];
  if (!row) throw errors.conflict('The expense was not saved.');
  return row;
}

export interface ProfitSummary {
  readonly salesMinor: number;
  readonly orderCount: number;
  readonly expensesMinor: number;
  readonly ownerDrawMinor: number;
  readonly netMinor: number;
  readonly byCategory: { category: string; amountMinor: number }[];
  readonly days: { day: string; salesMinor: number; expensesMinor: number }[];
}

export async function profitSummary(
  db: Db,
  params: { actor: SessionActor; branchId: string; from: Date; to: Date },
): Promise<ProfitSummary> {
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  assertBranchAccess(params.actor, tenantId, params.branchId);
  assertCan(params.actor, 'expense:read', params.branchId);

  const [salesRows, expenseRows] = await Promise.all([
    db
      .select({
        salesMinor: sql<number>`coalesce(sum(${orders.totalMinor}), 0)::int`,
        orderCount: sql<number>`count(*)::int`,
      })
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, tenantId),
          eq(orders.branchId, params.branchId),
          gte(orders.createdAt, params.from),
          lte(orders.createdAt, params.to),
          ne(orders.status, 'CANCELLED'),
          ne(orders.status, 'VOID'),
        ),
      ),
    db
      .select({
        category: expenses.category,
        isOwnerDraw: expenses.isOwnerDraw,
        amountMinor: sql<number>`coalesce(sum(${expenses.amountMinor}), 0)::int`,
        day: sql<string>`to_char(${expenses.spentAt}, 'YYYY-MM-DD')`,
      })
      .from(expenses)
      .where(
        and(
          eq(expenses.tenantId, tenantId),
          eq(expenses.branchId, params.branchId),
          gte(expenses.spentAt, params.from),
          lte(expenses.spentAt, params.to),
        ),
      )
      .groupBy(expenses.category, expenses.isOwnerDraw, sql`to_char(${expenses.spentAt}, 'YYYY-MM-DD')`),
  ]);

  const salesMinor = salesRows[0]?.salesMinor ?? 0;
  const orderCount = salesRows[0]?.orderCount ?? 0;

  let expensesMinor = 0;
  let ownerDrawMinor = 0;
  const byCategory = new Map<string, number>();
  const perDay = new Map<string, { salesMinor: number; expensesMinor: number }>();

  for (const row of expenseRows) {
    if (row.isOwnerDraw) {
      ownerDrawMinor += row.amountMinor;
    } else {
      expensesMinor += row.amountMinor;
      byCategory.set(row.category, (byCategory.get(row.category) ?? 0) + row.amountMinor);
    }
    const day = perDay.get(row.day) ?? { salesMinor: 0, expensesMinor: 0 };
    day.expensesMinor += row.isOwnerDraw ? 0 : row.amountMinor;
    perDay.set(row.day, day);
  }

  const salesByDay = await db
    .select({
      day: sql<string>`to_char(${orders.createdAt}, 'YYYY-MM-DD')`,
      salesMinor: sql<number>`coalesce(sum(${orders.totalMinor}), 0)::int`,
    })
    .from(orders)
    .where(
      and(
        eq(orders.tenantId, tenantId),
        eq(orders.branchId, params.branchId),
        gte(orders.createdAt, params.from),
        lte(orders.createdAt, params.to),
        ne(orders.status, 'CANCELLED'),
        ne(orders.status, 'VOID'),
      ),
    )
    .groupBy(sql`to_char(${orders.createdAt}, 'YYYY-MM-DD')`);

  for (const row of salesByDay) {
    const day = perDay.get(row.day) ?? { salesMinor: 0, expensesMinor: 0 };
    day.salesMinor = row.salesMinor;
    perDay.set(row.day, day);
  }

  return {
    salesMinor,
    orderCount,
    expensesMinor,
    ownerDrawMinor,
    netMinor: salesMinor - expensesMinor,
    byCategory: [...byCategory.entries()]
      .map(([category, amountMinor]) => ({ category, amountMinor }))
      .sort((a, b) => b.amountMinor - a.amountMinor),
    days: [...perDay.entries()]
      .map(([day, value]) => ({ day, ...value }))
      .sort((a, b) => a.day.localeCompare(b.day)),
  };
}
