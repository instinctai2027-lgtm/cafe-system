import { and, eq } from "drizzle-orm";

import type { Database } from "@/db";
import { branches, orders } from "@/db/schema";
import { netPaidSql } from "@/server/services/settled";
import { payments } from "@/db/schema";
import {
  assertBranchAccess,
  assertCan,
  resolveTenantScope,
} from "@/server/auth/actor";
import type { SessionActor } from "@/server/auth/session";
import { errors } from "@/server/errors";
import { orderIdFromStatusToken } from "@/lib/order-token";
import { loadOrderView, type OrderView } from "./order-view";
import { transitionOrder } from "./transition-order";

/**
 * Handing an order over by scanning its receipt.
 *
 * The scanner types whatever is printed: the Code 128 at the top of the receipt
 * (the order number) or the QR, which carries the signed token. Either way the
 * till finds the order, checks it is ready and paid, and only then marks it
 * delivered - the scan is the proof that the customer has the paper in hand.
 *
 * A branch that has turned the setting off keeps the ordinary manual button; the
 * scan still works there, it just is not required.
 */
export async function deliverByScan(
  db: Database,
  params: { actor: SessionActor; branchId: string; code: string },
): Promise<{ order: OrderView; via: "number" | "token" }> {
  const code = params.code.trim();
  if (!code) throw errors.validation("Scan the receipt first.");

  const branchRows = await db
    .select()
    .from(branches)
    .where(eq(branches.id, params.branchId))
    .limit(1);
  const branch = branchRows[0];
  if (!branch) throw errors.notFound("Branch not found.");
  const tenantId = resolveTenantScope(params.actor, branch.tenantId);
  assertBranchAccess(params.actor, tenantId, branch.id);
  assertCan(params.actor, "order:read", branch.id);

  let orderId: string | null = null;
  let via: "number" | "token" = "number";

  if (code.includes(".")) {
    orderId = orderIdFromStatusToken(code);
    via = "token";
    if (!orderId) throw errors.validation("That code is not one of ours.");
  } else {
    const digits = code.replace(/\D/g, "");
    if (!digits) throw errors.validation("Scan the receipt first.");
    const rows = await db
      .select({ id: orders.id })
      .from(orders)
      .where(
        and(
          eq(orders.tenantId, tenantId),
          eq(orders.branchId, branch.id),
          eq(orders.orderNumber, Number(digits)),
        ),
      )
      .limit(1);
    orderId = rows[0]?.id ?? null;
    if (!orderId) throw errors.notFound(`No order #${digits} at this branch.`);
  }

  const orderRows = await db
    .select()
    .from(orders)
    .where(eq(orders.id, orderId))
    .limit(1);
  const order = orderRows[0];
  if (!order || order.tenantId !== tenantId)
    throw errors.notFound("Order not found.");

  if (order.status === "SERVED") {
    const view = await loadOrderView(db, tenantId, order.id);
    if (!view) throw errors.internal("The order could not be loaded.");
    return { order: view, via };
  }
  if (order.status !== "READY" && order.status !== "PAID") {
    throw errors.conflict(
      "This order is not ready yet, so it cannot be handed over.",
      [{ field: "status", message: `Order is ${order.status}` }],
      "الأوردر لسه ما جاهزش، فمينفعش يتسلّم دلوقتي.",
    );
  }

  const paidRows = await db
    .select({ paid: netPaidSql })
    .from(payments)
    .where(
      and(eq(payments.tenantId, tenantId), eq(payments.orderId, order.id)),
    );
  const paidMinor = paidRows[0]?.paid ?? 0;
  if (paidMinor < order.totalMinor) {
    throw errors.conflict(
      "This order is not fully paid yet, so it cannot be handed over.",
      [
        {
          field: "paidMinor",
          message: "Order is not settled",
          dueMinor: order.totalMinor - paidMinor,
        },
      ],
      "الأوردر لسه ما اتدفعش بالكامل، فمينفعش يتسلّم دلوقتي.",
    );
  }

  const result = await transitionOrder(db, {
    actor: params.actor,
    orderId: order.id,
    input: { to: "SERVED" },
    viaScan: true,
  });
  return { order: result.order, via };
}
