import type { Db } from '@/db';
import { outboxEvents } from '@/db/schema';

/**
 * Durable event outbox.
 *
 * The event row is written in the same transaction as the business change, so
 * "order committed but no webhook queued" and "webhook queued but order rolled
 * back" are both impossible. Delivery is a separate request
 * (`src/server/services/webhook-dispatch.ts`), because a serverless function
 * cannot be trusted to finish work after it has responded.
 */

export type OutboxEventType =
  | 'order.created'
  | 'order.status_changed'
  /** An order already sent was changed at the till: the kitchen ticket is stale. */
  | 'order.edited'
  | 'order.ready'
  | 'order.paid'
  | 'order.cancelled'
  | 'order.voided'
  | 'payment.refunded'
  | 'inventory.low_stock'
  | 'shift.closed'
  /** A platform administrator started an owner PIN recovery: the owner is told. */
  | 'owner.pin_recovery_started';

export interface EnqueueEventInput {
  readonly tenantId: string;
  readonly branchId?: string | null;
  readonly type: OutboxEventType;
  readonly payload: Record<string, unknown>;
  readonly dedupeKey?: string | null;
}

export async function enqueueOutboxEvent(db: Db, input: EnqueueEventInput): Promise<void> {
  await db
    .insert(outboxEvents)
    .values({
      tenantId: input.tenantId,
      branchId: input.branchId ?? null,
      type: input.type,
      payload: input.payload,
      dedupeKey: input.dedupeKey ?? null,
      status: 'PENDING',
    })
    .onConflictDoNothing({ target: outboxEvents.dedupeKey });
}
