import { and, desc, eq, sql } from 'drizzle-orm';

import type { Database } from '@/db';
import {
  loyaltyAccounts,
  loyaltyTransactions,
  orders,
  wallets,
  walletTransactions,
} from '@/db/schema';
import { errors } from '@/server/errors';

/**
 * The customer's wallet and loyalty points.
 *
 * Both are ledgers, not numbers that get edited. Every movement is a row that
 * names the balance it produced, written inside the transaction that locked the
 * account, so the balance can always be rebuilt from history and a concurrent
 * pair of requests cannot both spend the same money. A balance never goes below
 * zero: the check is a database constraint as well as a service rule, because a
 * bug that skips the service rule must still be refused by the table.
 */

export type WalletKind = 'TOPUP' | 'PAYMENT' | 'REFUND' | 'ADJUSTMENT';
export type LoyaltyKind = 'EARN' | 'REDEEM' | 'ADJUST' | 'REVERSE';

export interface LedgerMovement {
  readonly tenantId: string;
  readonly customerId: string;
  readonly amountMinor: number;
  readonly kind: WalletKind;
  readonly note?: string | null;
  readonly orderId?: string | null;
  readonly idempotencyKey?: string | null;
  readonly actorUserId?: string | null;
}

async function ensureWallet(tx: Database, tenantId: string, customerId: string): Promise<string> {
  await tx
    .insert(wallets)
    .values({ tenantId, customerId })
    .onConflictDoNothing({ target: [wallets.tenantId, wallets.customerId] });
  const rows = await tx
    .select({ id: wallets.id })
    .from(wallets)
    .where(and(eq(wallets.tenantId, tenantId), eq(wallets.customerId, customerId)))
    .limit(1);
  if (!rows[0]) throw errors.internal('The wallet could not be created.');
  return rows[0].id;
}

/** Credits the wallet. Positive amount only. */
export async function creditWallet(db: Database, movement: LedgerMovement): Promise<number> {
  if (movement.amountMinor <= 0) throw errors.validation('A credit must be a positive amount.');

  return db.transaction(async (tx) => {
    const walletId = await ensureWallet(tx, movement.tenantId, movement.customerId);

    const locked = await tx
      .select({ balanceMinor: wallets.balanceMinor })
      .from(wallets)
      .where(eq(wallets.id, walletId))
      .for('update');
    const balance = locked[0]?.balanceMinor ?? 0;
    const next = balance + movement.amountMinor;

    await tx
      .update(wallets)
      .set({ balanceMinor: next, updatedAt: new Date() })
      .where(eq(wallets.id, walletId));

    await tx
      .insert(walletTransactions)
      .values({
        tenantId: movement.tenantId,
        walletId,
        customerId: movement.customerId,
        kind: movement.kind,
        amountMinor: movement.amountMinor,
        balanceAfterMinor: next,
        orderId: movement.orderId ?? null,
        note: movement.note ?? null,
        idempotencyKey: movement.idempotencyKey ?? null,
        createdByUserId: movement.actorUserId ?? null,
      })
      .onConflictDoNothing();

    return next;
  });
}

/** Debits the wallet, refusing to go below zero. Positive amount only. */
export async function debitWallet(db: Database, movement: LedgerMovement): Promise<number> {
  if (movement.amountMinor <= 0) throw errors.validation('A debit must be a positive amount.');

  return db.transaction(async (tx) => {
    const walletId = await ensureWallet(tx, movement.tenantId, movement.customerId);

    const locked = await tx
      .select({ balanceMinor: wallets.balanceMinor })
      .from(wallets)
      .where(eq(wallets.id, walletId))
      .for('update');
    const balance = locked[0]?.balanceMinor ?? 0;
    if (balance < movement.amountMinor) {
      throw errors.paymentExceedsBalance('The wallet balance is not enough for this payment.');
    }
    const next = balance - movement.amountMinor;

    await tx
      .update(wallets)
      .set({ balanceMinor: next, updatedAt: new Date() })
      .where(eq(wallets.id, walletId));

    await tx
      .insert(walletTransactions)
      .values({
        tenantId: movement.tenantId,
        walletId,
        customerId: movement.customerId,
        kind: movement.kind,
        amountMinor: -movement.amountMinor,
        balanceAfterMinor: next,
        orderId: movement.orderId ?? null,
        note: movement.note ?? null,
        idempotencyKey: movement.idempotencyKey ?? null,
        createdByUserId: movement.actorUserId ?? null,
      })
      .onConflictDoNothing();

    return next;
  });
}

async function ensureLoyalty(tx: Database, tenantId: string, customerId: string): Promise<string> {
  await tx
    .insert(loyaltyAccounts)
    .values({ tenantId, customerId })
    .onConflictDoNothing({ target: [loyaltyAccounts.tenantId, loyaltyAccounts.customerId] });
  const rows = await tx
    .select({ id: loyaltyAccounts.id })
    .from(loyaltyAccounts)
    .where(and(eq(loyaltyAccounts.tenantId, tenantId), eq(loyaltyAccounts.customerId, customerId)))
    .limit(1);
  if (!rows[0]) throw errors.internal('The loyalty account could not be created.');
  return rows[0].id;
}

export interface PointsMovement {
  readonly tenantId: string;
  readonly customerId: string;
  readonly points: number;
  readonly kind: LoyaltyKind;
  readonly note?: string | null;
  readonly orderId?: string | null;
  readonly idempotencyKey?: string | null;
  readonly actorUserId?: string | null;
}

/** Adds points. Positive only. */
export async function addPoints(db: Database, movement: PointsMovement): Promise<number> {
  if (movement.points <= 0) throw errors.validation('Points added must be a positive number.');

  return db.transaction(async (tx) => {
    const accountId = await ensureLoyalty(tx, movement.tenantId, movement.customerId);
    const locked = await tx
      .select({ pointsBalance: loyaltyAccounts.pointsBalance })
      .from(loyaltyAccounts)
      .where(eq(loyaltyAccounts.id, accountId))
      .for('update');
    const balance = locked[0]?.pointsBalance ?? 0;
    const next = balance + movement.points;

    await tx
      .update(loyaltyAccounts)
      .set({ pointsBalance: next, updatedAt: new Date() })
      .where(eq(loyaltyAccounts.id, accountId));

    await tx
      .insert(loyaltyTransactions)
      .values({
        tenantId: movement.tenantId,
        accountId,
        customerId: movement.customerId,
        kind: movement.kind,
        points: movement.points,
        balanceAfter: next,
        orderId: movement.orderId ?? null,
        note: movement.note ?? null,
        idempotencyKey: movement.idempotencyKey ?? null,
        createdByUserId: movement.actorUserId ?? null,
      })
      .onConflictDoNothing();

    return next;
  });
}

/** Spends points, refusing to go below zero. */
export async function redeemPoints(db: Database, movement: PointsMovement): Promise<number> {
  if (movement.points <= 0) throw errors.validation('Points redeemed must be a positive number.');

  return db.transaction(async (tx) => {
    const accountId = await ensureLoyalty(tx, movement.tenantId, movement.customerId);
    const locked = await tx
      .select({ pointsBalance: loyaltyAccounts.pointsBalance })
      .from(loyaltyAccounts)
      .where(eq(loyaltyAccounts.id, accountId))
      .for('update');
    const balance = locked[0]?.pointsBalance ?? 0;
    if (balance < movement.points) throw errors.validation('The points balance is not enough.');
    const next = balance - movement.points;

    await tx
      .update(loyaltyAccounts)
      .set({ pointsBalance: next, updatedAt: new Date() })
      .where(eq(loyaltyAccounts.id, accountId));

    await tx
      .insert(loyaltyTransactions)
      .values({
        tenantId: movement.tenantId,
        accountId,
        customerId: movement.customerId,
        kind: movement.kind,
        points: -movement.points,
        balanceAfter: next,
        orderId: movement.orderId ?? null,
        note: movement.note ?? null,
        idempotencyKey: movement.idempotencyKey ?? null,
        createdByUserId: movement.actorUserId ?? null,
      })
      .onConflictDoNothing();

    return next;
  });
}

export interface CustomerAccountView {
  readonly customer: {
    id: string;
    name: string;
    /** Null when no number was given; the account is still a complete record. */
    phone: string | null;
    barcode: string;
    createdAt: string;
  };
  readonly wallet: { balanceMinor: number; currency: string };
  readonly loyalty: { points: number };
  readonly orders: {
    id: string;
    orderNumber: number;
    status: string;
    totalMinor: number;
    currency: string;
    placedAt: string | null;
    branchId: string;
  }[];
  readonly walletHistory: {
    kind: string;
    amountMinor: number;
    balanceAfterMinor: number;
    note: string | null;
    createdAt: string;
  }[];
}

/** Everything the customer's own page shows, in one read. */
export async function getCustomerAccount(
  db: Database,
  params: {
    tenantId: string;
    customerId: string;
    name: string;
    phone: string | null;
    barcode: string;
    createdAt: Date;
  },
): Promise<CustomerAccountView> {
  const walletRows = await db
    .select({ balanceMinor: wallets.balanceMinor, currency: wallets.currency })
    .from(wallets)
    .where(and(eq(wallets.tenantId, params.tenantId), eq(wallets.customerId, params.customerId)))
    .limit(1);

  const loyaltyRows = await db
    .select({ points: loyaltyAccounts.pointsBalance })
    .from(loyaltyAccounts)
    .where(
      and(eq(loyaltyAccounts.tenantId, params.tenantId), eq(loyaltyAccounts.customerId, params.customerId)),
    )
    .limit(1);

  const orderRows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      status: orders.status,
      totalMinor: orders.totalMinor,
      currency: orders.currency,
      placedAt: orders.placedAt,
      branchId: orders.branchId,
    })
    .from(orders)
    .where(and(eq(orders.tenantId, params.tenantId), eq(orders.customerId, params.customerId)))
    .orderBy(desc(orders.placedAt))
    .limit(20);

  const history = await db
    .select({
      kind: walletTransactions.kind,
      amountMinor: walletTransactions.amountMinor,
      balanceAfterMinor: walletTransactions.balanceAfterMinor,
      note: walletTransactions.note,
      createdAt: walletTransactions.createdAt,
    })
    .from(walletTransactions)
    .where(
      and(
        eq(walletTransactions.tenantId, params.tenantId),
        eq(walletTransactions.customerId, params.customerId),
      ),
    )
    .orderBy(desc(walletTransactions.createdAt))
    .limit(20);

  return {
    customer: {
      id: params.customerId,
      name: params.name,
      phone: params.phone,
      barcode: params.barcode,
      createdAt: params.createdAt.toISOString(),
    },
    wallet: {
      balanceMinor: walletRows[0]?.balanceMinor ?? 0,
      currency: walletRows[0]?.currency ?? 'EGP',
    },
    loyalty: { points: loyaltyRows[0]?.points ?? 0 },
    orders: orderRows.map((row) => ({
      ...row,
      placedAt: row.placedAt ? row.placedAt.toISOString() : null,
    })),
    walletHistory: history.map((row) => ({
      ...row,
      createdAt: row.createdAt.toISOString(),
    })),
  };
}

/** Used by the seed and by tests: the balance a customer's ledger adds up to. */
export async function walletLedgerTotal(
  db: Database,
  tenantId: string,
  customerId: string,
): Promise<number> {
  const rows = await db
    .select({ total: sql<number>`coalesce(sum(${walletTransactions.amountMinor}), 0)::int` })
    .from(walletTransactions)
    .where(and(eq(walletTransactions.tenantId, tenantId), eq(walletTransactions.customerId, customerId)));
  return rows[0]?.total ?? 0;
}
