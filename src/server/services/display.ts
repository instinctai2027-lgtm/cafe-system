import { and, asc, desc, eq } from 'drizzle-orm';

import type { Db } from '@/db';
import { branches, displayState, managerCalls, orderItems, orders, organizations, users } from '@/db/schema';
import { assertBranchAccess } from '@/server/auth/actor';
import { requirePermission } from '@/server/auth/permissions';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';

/**
 * The customer-facing display.
 *
 * The cashier publishes the order they are working on; the screen behind the
 * counter reads that pointer and loads the order itself. The display therefore
 * shows exactly what the order says - never a copy that could drift - and the
 * pointer carries no customer data of its own.
 */

export async function publishDisplayOrder(
  db: Db,
  params: {
    actor: SessionActor;
    branchId: string;
    orderId: string | null;
    paymentMode?: DisplayPaymentMode | null;
  },
): Promise<void> {
  requirePermission(params.actor, 'order:read', params.branchId);
  const tenantId = params.actor.tenantId ?? '';
  assertBranchAccess(params.actor, tenantId, params.branchId);

  if (params.orderId) {
    const rows = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.id, params.orderId),
          eq(orders.tenantId, tenantId),
          eq(orders.branchId, params.branchId),
        ),
      )
      .limit(1);
    if (!rows[0]) throw errors.notFound('That order is not in this branch.');
  }

  await db
    .insert(displayState)
    .values({
      tenantId,
      branchId: params.branchId,
      userId: params.actor.userId,
      orderId: params.orderId,
      paymentMode: params.paymentMode ?? null,
      updatedByUserId: params.actor.userId,
    })
    .onConflictDoUpdate({
      target: displayState.userId,
      set: {
        orderId: params.orderId,
        paymentMode: params.paymentMode ?? null,
        updatedByUserId: params.actor.userId,
        updatedAt: new Date(),
      },
    });
}

export interface DisplayDraft {
  readonly items: { name: string; quantity: number; unitMinor: number; lineTotalMinor: number }[];
  readonly subtotalMinor: number;
  readonly serviceChargeMinor?: number;
  readonly taxMinor?: number;
  readonly discountMinor?: number;
  readonly totalMinor?: number;
}

/**
 * The till's running list, shown while the order is still being built.
 *
 * Nothing here identifies a customer and no order exists yet; it is what the
 * person at the counter is buying, so they can watch it being rung up.
 */
export async function publishDisplayDraft(
  db: Db,
  params: {
    actor: SessionActor;
    branchId: string;
    draft: DisplayDraft | null;
    paymentMode?: DisplayPaymentMode | null;
  },
): Promise<void> {
  requirePermission(params.actor, 'order:read', params.branchId);
  const tenantId = params.actor.tenantId ?? '';
  assertBranchAccess(params.actor, tenantId, params.branchId);

  const draft = params.draft
    ? {
        items: params.draft.items.slice(0, 60),
        subtotalMinor: params.draft.subtotalMinor,
        serviceChargeMinor: params.draft.serviceChargeMinor ?? 0,
        taxMinor: params.draft.taxMinor ?? 0,
        discountMinor: params.draft.discountMinor ?? 0,
        totalMinor: params.draft.totalMinor ?? params.draft.subtotalMinor,
      }
    : null;

  await db
    .insert(displayState)
    .values({
      tenantId,
      branchId: params.branchId,
      userId: params.actor.userId,
      orderId: null,
      draft,
      paymentMode: params.paymentMode ?? null,
      updatedByUserId: params.actor.userId,
    })
    .onConflictDoUpdate({
      target: displayState.userId,
      set: {
        draft,
        orderId: null,
        paymentMode: params.paymentMode ?? null,
        updatedByUserId: params.actor.userId,
        updatedAt: new Date(),
      },
    });
}

export interface DisplayOrderView {
  readonly orderNumber: number;
  readonly currency: string;
  readonly status: string;
  readonly items: {
    name: string;
    quantity: number;
    unitMinor: number;
    lineTotalMinor: number;
    modifiers: string[];
  }[];
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly taxMinor: number;
  readonly serviceChargeMinor: number;
  readonly totalMinor: number;
}

export interface DisplayView {
  readonly publishedAt: string | null;
  /** The cafe's own name, which is what the screen leads with. */
  readonly cafeName: string;
  readonly branchName: string;
  readonly cashierName: string | null;
  readonly order: DisplayOrderView | null;
  /**
   * Set when the cashier is taking an e-wallet or InstaPay payment: the screen
   * then shows the total and the number to send it to, instead of the item list.
   */
  readonly payment: { mode: 'EWALLET' | 'INSTAPAY'; walletNumber: string | null; instapayHandle: string | null } | null;
  /**
   * When the screen should fall back to the welcome state on its own, if the
   * order is finished. Null while the order is still being worked on.
   */
  readonly hideAfter: string | null;
  /** What the till is ringing up right now, before the order is sent. */
  readonly draft: DisplayDraft | null;
  /**
   * A manager call this counter made and nobody has answered yet. The screen
   * behind the customer says so, in red, until it is answered or withdrawn.
   */
  readonly managerCall: { id: string; calledAt: string; calledByName: string } | null;
}

/**
 * The names the screen shows: the cafe first, then the branch, and the cashier
 * whose till this screen belongs to at the bottom.
 */
async function loadIdentity(
  db: Db,
  params: { tenantId: string; branchId: string; userId: string },
): Promise<{
  cafeName: string;
  branchName: string;
  cashierName: string | null;
  walletNumber: string | null;
  instapayHandle: string | null;
}> {
  const rows = await db
    .select({ cafeName: organizations.name, branchName: branches.name })
    .from(branches)
    .innerJoin(organizations, eq(organizations.id, branches.tenantId))
    .where(and(eq(branches.id, params.branchId), eq(branches.tenantId, params.tenantId)))
    .limit(1);
  const cashier = await db
    .select({ fullName: users.fullName, walletNumber: users.walletNumber, instapayHandle: users.instapayHandle })
    .from(users)
    .where(eq(users.id, params.userId))
    .limit(1);
  return {
    cafeName: rows[0]?.cafeName ?? rows[0]?.branchName ?? '',
    branchName: rows[0]?.branchName ?? '',
    cashierName: cashier[0]?.fullName ?? null,
    walletNumber: cashier[0]?.walletNumber ?? null,
    instapayHandle: cashier[0]?.instapayHandle ?? null,
  };
}

/** The payment the till is waiting for, when it needs the customer's phone. */
export type DisplayPaymentMode = 'CASH' | 'CARD' | 'WALLET' | 'EWALLET' | 'INSTAPAY';

/** An order in one of these states is finished as far as the counter is concerned. */
const FINISHED_STATUSES = new Set(['PAID', 'SERVED', 'CANCELLED', 'VOID']);

/**
 * How long a finished order stays on the screen before it clears itself.
 *
 * The customer still needs to read the total and the change, so the screen does
 * not snap away the moment the cashier takes the money; it holds for five seconds
 * and then returns to the welcome state without anyone touching it. A new order
 * takes over immediately, because that is what the next customer is waiting for.
 * Five rather than ten because the queue moves faster than the reading does, and
 * the number stays settable from DISPLAY_HOLD_SECONDS for a cafe that wants it
 * back.
 */
const DEFAULT_HOLD_SECONDS = 5;

export function finishedHoldMs(): number {
  const seconds = Number.parseInt(process.env.DISPLAY_HOLD_SECONDS ?? String(DEFAULT_HOLD_SECONDS), 10);
  return (Number.isFinite(seconds) && seconds >= 0 ? seconds : DEFAULT_HOLD_SECONDS) * 1000;
}

/**
 * What the screen should show for a branch.
 *
 * The order is read with a branch-scoped query, so a device cannot see another
 * branch's order even if the pointer were wrong. No customer name and no phone
 * number come back: the screen faces the room.
 */
export async function getDisplayView(
  db: Db,
  params: { tenantId: string; branchId: string; userId: string },
): Promise<DisplayView> {
  // One pointer per cashier: this screen shows what this till is working on and
  // never what the cashier at the other end of the branch is doing.
  const state = await db
    .select({
      orderId: displayState.orderId,
      updatedAt: displayState.updatedAt,
      userId: displayState.userId,
      paymentMode: displayState.paymentMode,
      draft: displayState.draft,
    })
    .from(displayState)
    .where(and(eq(displayState.branchId, params.branchId), eq(displayState.userId, params.userId)))
    .limit(1);

  const identity = await loadIdentity(db, params);
  const managerCall = await openManagerCall(db, params);
  const pointer = state[0];
  if (!pointer?.orderId) {
    const draft = (pointer?.draft as DisplayDraft | null) ?? null;
    const mode = pointer?.paymentMode;
    const payment: DisplayView['payment'] =
      draft && (mode === 'EWALLET' || mode === 'INSTAPAY')
        ? { mode, walletNumber: identity.walletNumber, instapayHandle: identity.instapayHandle }
        : null;
    return {
      ...identity,
      publishedAt: pointer?.updatedAt ? pointer.updatedAt.toISOString() : null,
      order: null,
      hideAfter: null,
      payment,
      draft,
      managerCall,
    };
  }

  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      currency: orders.currency,
      status: orders.status,
      subtotalMinor: orders.subtotalMinor,
      discountMinor: orders.discountMinor,
      taxMinor: orders.taxMinor,
      serviceChargeMinor: orders.serviceChargeMinor,
      totalMinor: orders.totalMinor,
      updatedAt: orders.updatedAt,
    })
    .from(orders)
    .where(
      and(
        eq(orders.id, pointer.orderId),
        eq(orders.tenantId, params.tenantId),
        eq(orders.branchId, params.branchId),
      ),
    )
    .limit(1);

  const order = rows[0];
  if (!order) return { ...identity, publishedAt: null, order: null, hideAfter: null, payment: null, draft: null, managerCall };

  /*
   * A finished order clears itself. Without this the screen keeps the last
   * receipt up until somebody remembers to unpublish it, which is exactly what a
   * customer walking up to the counter sees: a stale total that looks live.
   */
  let hideAfter: string | null = null;
  if (FINISHED_STATUSES.has(order.status)) {
    const clearsAt = new Date(order.updatedAt.getTime() + finishedHoldMs());
    if (Date.now() >= clearsAt.getTime()) {
      await clearDisplayPointer(db, params, pointer.orderId, pointer.userId);
      return { ...identity, publishedAt: null, order: null, hideAfter: null, payment: null, draft: null, managerCall };
    }
    hideAfter = clearsAt.toISOString();
  }

  const itemRows = await db
    .select({
      name: orderItems.productNameSnapshot,
      quantity: orderItems.quantity,
      unitMinor: orderItems.unitPriceMinor,
      lineTotalMinor: orderItems.lineTotalMinor,
      modifiers: orderItems.modifiersSnapshot,
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, order.id))
    .orderBy(asc(orderItems.createdAt));

  // The customer needs the number to send to, and it belongs to the cashier who
  // took the order - not to the branch.
  let payment: DisplayView['payment'] = null;
  const mode = pointer.paymentMode;
  if ((mode === 'EWALLET' || mode === 'INSTAPAY') && !FINISHED_STATUSES.has(order.status)) {
    const cashier = await db
      .select({ walletNumber: users.walletNumber, instapayHandle: users.instapayHandle })
      .from(users)
      .where(eq(users.id, params.userId))
      .limit(1);
    payment = {
      mode,
      walletNumber: cashier[0]?.walletNumber ?? null,
      instapayHandle: cashier[0]?.instapayHandle ?? null,
    };
  }

  return {
    ...identity,
    publishedAt: pointer.updatedAt.toISOString(),
    hideAfter,
    draft: null,
    payment,
    managerCall,
    order: {
      orderNumber: order.orderNumber,
      currency: order.currency,
      status: order.status,
      subtotalMinor: order.subtotalMinor,
      discountMinor: order.discountMinor,
      taxMinor: order.taxMinor,
      serviceChargeMinor: order.serviceChargeMinor,
      totalMinor: order.totalMinor,
      items: itemRows.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        unitMinor: item.unitMinor,
        lineTotalMinor: item.lineTotalMinor,
        modifiers: (item.modifiers ?? []).map((modifier) => modifier.name).filter(Boolean),
      })),
    },
  };
}

/**
 * The manager call this counter made and nobody has answered.
 *
 * It is scoped to the cashier whose screen this is, so the display behind one
 * till never announces a call made at the other end of the branch.
 */
async function openManagerCall(
  db: Db,
  params: { branchId: string; userId: string },
): Promise<DisplayView['managerCall']> {
  const rows = await db
    .select({
      id: managerCalls.id,
      createdAt: managerCalls.createdAt,
      calledByName: managerCalls.calledByName,
    })
    .from(managerCalls)
    .where(
      and(
        eq(managerCalls.branchId, params.branchId),
        eq(managerCalls.calledByUserId, params.userId),
        eq(managerCalls.status, 'OPEN'),
      ),
    )
    .orderBy(desc(managerCalls.createdAt))
    .limit(1);
  const call = rows[0];
  if (!call) return null;
  return { id: call.id, calledAt: call.createdAt.toISOString(), calledByName: call.calledByName };
}

/**
 * Drops the pointer to a finished order.
 *
 * Conditional on the pointer still being the same order, so a cashier who
 * published the next order in the meantime does not lose it to this cleanup.
 */
async function clearDisplayPointer(
  db: Db,
  params: { branchId: string },
  orderId: string,
  userId: string,
): Promise<void> {
  await db
    .update(displayState)
    // The draft and the payment mode go with the pointer: leaving them behind is
    // how a paid order's screen came back to "send the money" after the thanks.
    .set({ orderId: null, draft: null, paymentMode: null, updatedAt: new Date() })
    .where(
      and(
        eq(displayState.branchId, params.branchId),
        eq(displayState.userId, userId),
        eq(displayState.orderId, orderId),
      ),
    );
}
