import { inArray, sql } from 'drizzle-orm';
import { payments } from '@/db/schema';

/**
 * Rows that moved money. A fully refunded payment is flagged REFUNDED, but the
 * sale still happened and its refund is a row of its own: leaving the original
 * out would subtract the refund twice.
 */
export const isSettled = () => inArray(payments.status, ['COMPLETED', 'REFUNDED']);

/** Money an order still holds: payments minus refunds, in minor units. */
export const netPaidSql = sql<number>`coalesce(sum(case
  when ${payments.status} not in ('COMPLETED', 'REFUNDED') then 0
  when ${payments.refundOfPaymentId} is null then ${payments.amountMinor}
  else -${payments.amountMinor} end), 0)::int`;
