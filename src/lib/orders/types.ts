/**
 * Order domain types shared by the database schema, the services and the UI.
 * Keeping them out of `schema.ts` lets the schema import the JSONB snapshot
 * shape without a circular import.
 */

export const ORDER_STATUSES = [
  'DRAFT',
  'SUBMITTED',
  'IN_PREP',
  'READY',
  'SERVED',
  'PAID',
  'CANCELLED',
  'VOID',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_SOURCES = ['WAITER', 'QR', 'KIOSK', 'POS', 'WEBSITE'] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

export const SERVICE_TYPES = ['DINE_IN', 'TAKEAWAY'] as const;
export type ServiceType = (typeof SERVICE_TYPES)[number];

export const ORDER_ITEM_STATUSES = ['PENDING', 'IN_PREP', 'READY', 'SERVED', 'CANCELLED'] as const;
export type OrderItemStatus = (typeof ORDER_ITEM_STATUSES)[number];

export const STATIONS = ['KITCHEN', 'BAR', 'BAKERY', 'NONE'] as const;
export type Station = (typeof STATIONS)[number];

/**
 * Every way a till can take money. The database enum carries the same five
 * (migration 0021); this list is what the API accepts, so the two have to move
 * together - a method the screen offers but this list does not know is a sale
 * the server refuses.
 */
export const PAYMENT_METHODS = ['CASH', 'CARD', 'WALLET', 'EWALLET', 'INSTAPAY'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = ['PENDING', 'COMPLETED', 'FAILED', 'REFUNDED', 'VOIDED'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const SHIFT_STATUSES = ['OPEN', 'CLOSED'] as const;
export type ShiftStatus = (typeof SHIFT_STATUSES)[number];

export const LEDGER_REASONS = [
  'ORDER_DEDUCTION',
  'RESTOCK',
  'MANUAL_ADJUSTMENT',
  'REVERSAL',
  'WASTAGE',
] as const;
export type LedgerReason = (typeof LEDGER_REASONS)[number];

export const UNITS = ['GRAM', 'MILLILITRE', 'PIECE'] as const;
export type UnitOfMeasure = (typeof UNITS)[number];

export const OUTBOX_STATUSES = ['PENDING', 'PROCESSING', 'DELIVERED', 'FAILED', 'DEAD'] as const;
export type OutboxStatus = (typeof OUTBOX_STATUSES)[number];

export const DELIVERY_STATUSES = ['PENDING', 'PROCESSING', 'DELIVERED', 'FAILED', 'DEAD'] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const TABLE_STATUSES = ['AVAILABLE', 'OCCUPIED', 'RESERVED', 'CLEANING', 'OUT_OF_SERVICE'] as const;
export type TableStatus = (typeof TABLE_STATUSES)[number];

/** Immutable record of one modifier as it was priced at order time. */
export interface ModifierSnapshot {
  readonly modifierId: string;
  readonly groupId: string;
  readonly groupName: string;
  readonly name: string;
  readonly priceDeltaMinor: number;
}

export interface OrderTotals {
  readonly subtotalMinor: number;
  readonly discountMinor: number;
  readonly taxMinor: number;
  readonly serviceChargeMinor: number;
  readonly totalMinor: number;
}
