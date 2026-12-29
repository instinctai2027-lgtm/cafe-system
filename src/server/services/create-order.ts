import { and, eq, sql } from 'drizzle-orm';
import type { Database, Db } from '@/db';
import { withTransaction } from '@/db';
import { branches, customers, diningTables, orderItems, orders } from '@/db/schema';
import type { Order } from '@/db/schema';
import { canonicalJson } from '@/lib/canonical-json';
import { sha256Hex } from '@/lib/ids';
import type { OrderSource, OrderStatus, ServiceType } from '@/lib/orders/types';
import { assertBranchAccess, assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { isUniqueViolation } from '@/server/db-errors';
import { errors } from '@/server/errors';
import type {
  CreateOrderInput,
  CreatePublicOrderInput,
  CreateWebsiteOrderInput,
} from '@/server/validation/orders';
import { writeAuditLog } from './audit';
import { assertCustomerLink } from './customers';
import { deductStock } from './inventory';
import { loadBranchContext, loadMenuContext, type BranchContext } from './menu-context';
import { loadOrderView, toOrderView, type OrderView } from './order-view';
import { enqueueOutboxEvent } from './outbox';
import { priceOrder, type PricedLine } from './pricing';
import { loadRecipes, requirementsFor } from './recipes';
import { resolveBranchByKioskToken, resolveTableByQrToken } from './table-context';
import { touchKiosk } from './kiosk-devices';

/**
 * Order creation.
 *
 * The whole flow runs in one transaction: number allocation, price calculation
 * from the database, the order and its immutable snapshots, the stock
 * deductions, the ledger entries, the audit entry and the outbox event. Either
 * all of it is committed or none of it is - which is what makes the rollback
 * and duplicate-submission tests meaningful.
 */

export interface RequestMeta {
  readonly ip?: string | null;
  readonly userAgent?: string | null;
}

export interface CreateOrderResult {
  readonly order: OrderView;
  /** True when this call returned an order that already existed for the key. */
  readonly replayed: boolean;
}

interface ResolvedScope {
  readonly tenantId: string;
  readonly branch: BranchContext;
  readonly tableId: string | null;
  /** The customer account this order belongs to, when one is linked. */
  readonly customerId: string | null;
  readonly source: OrderSource;
  readonly serviceType: ServiceType;
  readonly actor: SessionActor | null;
  readonly publicRequest: boolean;
}

type OrderInput = CreateOrderInput | CreatePublicOrderInput | CreateWebsiteOrderInput;

export async function createStaffOrder(
  db: Database,
  params: { actor: SessionActor; input: CreateOrderInput; idempotencyKey: string; meta?: RequestMeta },
): Promise<CreateOrderResult> {
  const branch = await loadBranchContext(db, params.input.branchId);
  const tenantId = resolveTenantScope(params.actor, branch.tenantId);
  assertBranchAccess(params.actor, tenantId, branch.id);
  assertCan(params.actor, 'order:create', branch.id);

  if (!branch.isActive || !branch.organizationActive) {
    throw errors.conflict('This branch is not accepting orders right now.');
  }

  let tableId: string | null = params.input.tableId ?? null;
  if (tableId) {
    const tableRows = await db
      .select({ id: diningTables.id })
      .from(diningTables)
      .where(
        and(
          eq(diningTables.id, tableId),
          eq(diningTables.tenantId, tenantId),
          eq(diningTables.branchId, branch.id),
          eq(diningTables.isActive, true),
        ),
      )
      .limit(1);
    if (!tableRows[0]) {
      throw errors.validation('That table is not part of this branch.', [
        { field: 'tableId', message: 'Unknown table for branch' },
      ]);
    }
  }
  if (params.input.serviceType === 'DINE_IN' && !tableId) {
    tableId = null;
  }

  /**
   * A cashier order must name the customer it belongs to.
   *
   * The counter is the only place where a person is standing in front of the
   * staff, so it is the only channel where the link can be taken reliably; a
   * table, kiosk or website order may arrive before anybody is identified, and
   * those channels keep working exactly as they did.
   */
  /**
   * A customer is optional on every channel, the counter included.
   *
   * The till used to insist on a linked customer, which turned a coffee into a
   * form to fill in. A name on the bill, a number, both, or nobody at all are all
   * complete orders now; the name and number are snapshotted onto the order when
   * they are given.
   */
  const customerId = params.input.customerId ?? null;
  let linked: { id: string; name: string; phone: string | null } | null = null;
  if (customerId) {
    linked = await assertCustomerLink(db, { actor: params.actor, tenantId, customerId });
  }

  const scope: ResolvedScope = {
    tenantId,
    branch,
    tableId,
    customerId,
    source: params.input.source,
    serviceType: params.input.serviceType,
    actor: params.actor,
    publicRequest: false,
  };

  return executeCreate(
    db,
    scope,
    {
      ...params.input,
      // Snapshot the name and number onto the order: the receipt is a record of
      // the sale, not a live view of the customer's account.
      customerName: params.input.customerName ?? linked?.name ?? null,
      customerPhone: params.input.customerPhone ?? linked?.phone ?? null,
    },
    params.idempotencyKey,
    params.meta ?? {},
  );
}

export async function createPublicOrder(
  db: Database,
  params: { input: CreatePublicOrderInput; idempotencyKey: string; meta?: RequestMeta },
): Promise<CreateOrderResult> {
  let branch: BranchContext;
  let tableId: string | null = null;
  /** Which kiosk placed this order, when it came from one. */
  let kioskDeviceId: string | null = null;

  if (params.input.qrToken) {
    const context = await resolveTableByQrToken(db, params.input.qrToken);
    branch = context.branch;
    tableId = context.tableId;
    if (params.input.serviceType !== 'DINE_IN') {
      throw errors.validation('A table QR code orders for dine-in. Use the kiosk for takeaway.', [
        { field: 'serviceType', message: 'QR ordering is dine-in only' },
      ]);
    }
  } else if (params.input.kioskToken) {
    const kiosk = await resolveBranchByKioskToken(db, params.input.kioskToken);
    branch = kiosk;
    kioskDeviceId = kiosk.deviceId;
    tableId = null;
  } else {
    throw errors.validation('A QR code or kiosk code is required.', [
      { field: 'qrToken', message: 'Missing table or kiosk code' },
    ]);
  }

  if (!branch.isActive || !branch.organizationActive) {
    throw errors.conflict('This branch is not accepting orders right now.');
  }

  const customerId = params.input.customerId ?? null;
  if (customerId) {
    // A public order may name its customer (the website signs them in), but the
    // link is checked against this tenant all the same.
    const rows = await db
      .select({ id: customers.id })
      .from(customers)
      .where(and(eq(customers.tenantId, branch.tenantId), eq(customers.id, customerId)))
      .limit(1);
    if (!rows[0]) {
      throw errors.validation('That customer is not in this organisation.', [
        { field: 'customerId', message: customerId },
      ]);
    }
  }

  const scope: ResolvedScope = {
    tenantId: branch.tenantId,
    branch,
    tableId,
    customerId,
    source: params.input.source,
    serviceType: params.input.serviceType,
    actor: null,
    publicRequest: true,
  };

  const created = await executeCreate(db, scope, params.input, params.idempotencyKey, params.meta ?? {});

  // The device is counted after the sale is committed: a kiosk that is slow to be
  // marked must never hold up the order in front of the customer.
  if (kioskDeviceId) {
    await touchKiosk(db, kioskDeviceId, params.meta?.ip ?? null).catch(() => {
      /* last-seen is a convenience, not part of the sale */
    });
  }

  return created;
}

/**
 * An order placed on the customer website by a signed-in customer.
 *
 * The branch comes from the request, the tenant from the branch, and the
 * customer from the session - never from the body. The customer is attached to
 * the order the same way a cashier's linked customer is, so the cashier sees it
 * in the online-orders list and the customer sees it in their own history.
 */
export async function createWebsiteOrder(
  db: Database,
  params: {
    tenantId: string;
    customerId: string;
    branchId: string;
    input: CreateWebsiteOrderInput;
    idempotencyKey: string;
    meta?: RequestMeta;
  },
): Promise<CreateOrderResult> {
  const branchRows = await db
    .select()
    .from(branches)
    .where(and(eq(branches.id, params.branchId), eq(branches.tenantId, params.tenantId)))
    .limit(1);
  const branch = branchRows[0];
  if (!branch) throw errors.notFound('That branch was not found.');
  if (!branch.isActive) throw errors.conflict('This branch is not accepting orders right now.');

  const scope: ResolvedScope = {
    tenantId: params.tenantId,
    branch: branch as unknown as BranchContext,
    tableId: null,
    customerId: params.customerId,
    source: 'WEBSITE',
    serviceType: params.input.serviceType,
    actor: null,
    publicRequest: true,
  };

  return executeCreate(db, scope, params.input, params.idempotencyKey, params.meta ?? {});
}

async function executeCreate(
  db: Database,
  scope: ResolvedScope,
  input: OrderInput,
  idempotencyKey: string,
  meta: RequestMeta,
): Promise<CreateOrderResult> {
  const requestHash = hashRequest(scope, input);

  const existing = await findByIdempotencyKey(db, scope.tenantId, idempotencyKey);
  if (existing) return replay(db, existing, requestHash);

  try {
    return await withTransaction(db, async (tx) => {
      const raced = await findByIdempotencyKey(tx, scope.tenantId, idempotencyKey);
      if (raced) return replay(tx, raced, requestHash);

      const status: OrderStatus = input.status ?? 'SUBMITTED';

      // Allocate the branch-local order number. The advisory lock serialises
      // only the numbering for this branch and is released at commit.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${scope.branch.id}, 0))`);
      const numberRows = await tx
        .select({ maxNumber: sql<number>`coalesce(max(${orders.orderNumber}), 0)::int` })
        .from(orders)
        .where(and(eq(orders.tenantId, scope.tenantId), eq(orders.branchId, scope.branch.id)));
      const orderNumber = (numberRows[0]?.maxNumber ?? 0) + 1;

      const menu = await loadMenuContext(
        tx,
        { id: scope.branch.id, tenantId: scope.tenantId },
        { productIds: input.items.map((item) => item.productId) },
      );

      const priced = priceOrder({
        lines: input.items,
        products: menu.products,
        modifiers: menu.modifiers,
        groups: menu.groups,
        modifierPrices: menu.modifierPrices,
        taxRateBp: scope.branch.taxRateBp,
        serviceChargeBp: scope.branch.serviceChargeBp,
      });

      if (
        input.expectedTotalMinor !== undefined &&
        input.expectedTotalMinor !== null &&
        input.expectedTotalMinor !== priced.totalMinor
      ) {
        throw errors.priceChanged(
          'Prices changed since this order was started. Review the total and submit again.',
          [
            {
              field: 'expectedTotalMinor',
              message: 'Total differs from the price on the device',
              expectedTotalMinor: input.expectedTotalMinor,
              actualTotalMinor: priced.totalMinor,
            },
          ],
        );
      }

      const now = new Date();
      const insertedOrder = await tx
        .insert(orders)
        .values({
          tenantId: scope.tenantId,
          branchId: scope.branch.id,
          orderNumber,
          tableId: scope.tableId,
          customerId: scope.customerId,
          status,
          source: scope.source,
          serviceType: scope.serviceType,
          idempotencyKey,
          requestHash,
          currency: scope.branch.currency,
          subtotalMinor: priced.subtotalMinor,
          discountMinor: 0,
          taxMinor: priced.taxMinor,
          serviceChargeMinor: priced.serviceChargeMinor,
          totalMinor: priced.totalMinor,
          notes: input.notes ?? null,
          customerName: input.customerName ?? null,
          customerPhone: input.customerPhone ?? null,
          createdByUserId: scope.actor?.userId ?? null,
          placedAt: status === 'SUBMITTED' ? now : null,
          createdAt: now,
          updatedAt: now,
        })
        .returning();

      const order = insertedOrder[0];
      if (!order) throw errors.internal('The order could not be created.');

      const insertedItems = await tx
        .insert(orderItems)
        .values(
          priced.lines.map((line) => ({
            tenantId: scope.tenantId,
            branchId: scope.branch.id,
            orderId: order.id,
            productId: line.productId,
            productNameSnapshot: line.productName,
            productNameArSnapshot: line.productNameAr,
            skuSnapshot: line.sku,
            unitPriceMinor: line.unitPriceMinor,
            quantity: line.quantity,
            modifiersSnapshot: line.modifiers,
            modifiersTotalMinor: line.modifiersTotalMinor,
            lineTotalMinor: line.lineTotalMinor,
            notes: line.notes,
            station: line.station === 'NONE' ? 'KITCHEN' : line.station,
            status: 'PENDING' as const,
          })),
        )
        .returning();

      if (status === 'SUBMITTED') {
        const requirements = await computeRequirements(tx, scope.tenantId, priced.lines);
        await deductStock(
          tx,
          {
            tenantId: scope.tenantId,
            branchId: scope.branch.id,
            orderId: order.id,
            actorUserId: scope.actor?.userId ?? null,
          },
          requirements,
          { note: `Order #${order.orderNumber}` },
        );

        if (scope.tableId) {
          await tx
            .update(diningTables)
            .set({ status: 'OCCUPIED', updatedAt: now })
            .where(
              and(
                eq(diningTables.id, scope.tableId),
                eq(diningTables.tenantId, scope.tenantId),
                eq(diningTables.status, 'AVAILABLE'),
              ),
            );
        }
      }

      await writeAuditLog(tx, {
        tenantId: scope.tenantId,
        branchId: scope.branch.id,
        actorUserId: scope.actor?.userId ?? null,
        actorRole: scope.actor?.roles.map((role) => role.code).join(',') ?? 'CUSTOMER',
        action: 'order.created',
        entityType: 'order',
        entityId: order.id,
        after: {
          orderNumber: order.orderNumber,
          status: order.status,
          source: order.source,
          totalMinor: order.totalMinor,
          itemCount: priced.lines.length,
        },
        metadata: { publicRequest: scope.publicRequest, idempotencyKey },
        ip: meta.ip ?? null,
        userAgent: meta.userAgent ?? null,
      });

      await enqueueOutboxEvent(tx, {
        tenantId: scope.tenantId,
        branchId: scope.branch.id,
        type: 'order.created',
        // One submission, one event, however many times a retry replays it.
        dedupeKey: `order:${order.id}:submitted:v${order.version}`,
        payload: {
          orderId: order.id,
          orderNumber: order.orderNumber,
          branchId: scope.branch.id,
          status: order.status,
          source: order.source,
          serviceType: order.serviceType,
          totalMinor: order.totalMinor,
          currency: order.currency,
          items: priced.lines.map((line) => ({
            productId: line.productId,
            name: line.productName,
            quantity: line.quantity,
            station: line.station === 'NONE' ? 'KITCHEN' : line.station,
          })),
        },
      });

      return { order: toOrderView(order, insertedItems, 0), replayed: false };
    });
  } catch (error) {
    if (isUniqueViolation(error, 'orders_tenant_idempotency_uq')) {
      const raced = await findByIdempotencyKey(db, scope.tenantId, idempotencyKey);
      if (raced) return replay(db, raced, requestHash);
    }
    throw error;
  }
}

export async function computeRequirements(
  db: Db,
  tenantId: string,
  lines: readonly PricedLine[],
): Promise<Map<string, number>> {
  const recipeLines = await loadRecipes(db, tenantId, lines.map((line) => line.productId));
  return requirementsFor(
    lines.map((line) => ({
      productId: line.productId,
      quantity: line.quantity,
      modifiers: line.modifiers,
    })),
    recipeLines,
  );
}

async function findByIdempotencyKey(
  db: Db,
  tenantId: string,
  idempotencyKey: string,
): Promise<Order | undefined> {
  const rows = await db
    .select()
    .from(orders)
    .where(and(eq(orders.tenantId, tenantId), eq(orders.idempotencyKey, idempotencyKey)))
    .limit(1);
  return rows[0];
}

async function replay(db: Db, existing: Order, requestHash: string): Promise<CreateOrderResult> {
  if (existing.requestHash !== requestHash) {
    throw errors.idempotencyReuse(
      'This idempotency key was already used for a different order. Use a new key for a new order.',
    );
  }
  const view = await loadOrderView(db, existing.tenantId, existing.id);
  if (!view) throw errors.internal('The original order could not be loaded for this retry.');
  return { order: view, replayed: true };
}

/**
 * Hash of the parts of a request that make it "the same order".
 *
 * Items are sorted and their modifier ids normalised, so sending the same
 * drinks in a different order is still a retry. `expectedTotalMinor` is a hint
 * from the device, not part of the order, so it is excluded - otherwise a
 * tablet that refreshed its prices between retries would be told it had reused
 * its key.
 */
function hashRequest(scope: ResolvedScope, input: OrderInput): string {
  const items = input.items
    .map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      modifierIds: [...item.modifierIds].sort(),
      notes: item.notes ?? null,
    }))
    .sort((a, b) => {
      const keyA = `${a.productId}|${a.modifierIds.join(',')}|${a.notes ?? ''}`;
      const keyB = `${b.productId}|${b.modifierIds.join(',')}|${b.notes ?? ''}`;
      return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
    });

  return sha256Hex(
    canonicalJson({
      branchId: scope.branch.id,
      tableId: scope.tableId,
      source: scope.source,
      serviceType: scope.serviceType,
      status: input.status ?? 'SUBMITTED',
      items,
      notes: input.notes ?? null,
      customerId: input.customerId ?? null,
      customerName: input.customerName ?? null,
      customerPhone: input.customerPhone ?? null,
    }),
  );
}
