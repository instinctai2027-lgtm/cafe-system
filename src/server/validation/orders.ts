import { z } from 'zod';
import { ORDER_SOURCES, ORDER_STATUSES, SERVICE_TYPES } from '@/lib/orders/types';

/**
 * Request validation.
 *
 * Every schema is strict: unknown keys are rejected rather than ignored, so a
 * client that tries to send `unitPriceMinor` or `totalMinor` gets a clear
 * validation error instead of silently having its price dropped. The server
 * never reads a price from the request.
 */

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8, 'Idempotency keys must be at least 8 characters')
  .max(128)
  .regex(/^[A-Za-z0-9._:-]+$/, 'Idempotency keys may contain letters, digits, dot, underscore, colon and dash');

const notesSchema = z.string().trim().max(280).nullable().optional();

export const orderItemInputSchema = z
  .object({
    productId: z.string().uuid(),
    quantity: z.number().int().min(1).max(50),
    modifierIds: z.array(z.string().uuid()).max(20).default([]),
    notes: notesSchema,
  })
  .strict();

const orderBaseSchema = z
  .object({
    /** SUBMITTED sends the order to the kitchen and takes stock; DRAFT holds it. */
    status: z.enum(['DRAFT', 'SUBMITTED']).default('SUBMITTED'),
    serviceType: z.enum(SERVICE_TYPES),
    items: z.array(orderItemInputSchema).min(1).max(60),
    notes: z.string().trim().max(500).nullable().optional(),
    /** The account this order belongs to. Required for a cashier order. */
    customerId: z.string().uuid().nullable().optional(),
    customerName: z.string().trim().max(120).nullable().optional(),
    customerPhone: z
      .string()
      .trim()
      .max(32)
      .regex(/^[+0-9 ()-]*$/, 'Phone may contain digits, spaces, +, - and parentheses')
      .nullable()
      .optional(),
    expectedTotalMinor: z.number().int().min(0).nullable().optional(),
  })
  .strict();

export const createOrderSchema = orderBaseSchema
  .extend({
    branchId: z.string().uuid(),
    tableId: z.string().uuid().nullable().optional(),
    source: z.enum(ORDER_SOURCES).default('WAITER'),
  })
  .strict();

export const createPublicOrderSchema = orderBaseSchema
  .extend({
    /** Table QR code: identifies the branch and the table in one opaque token. */
    qrToken: z.string().trim().min(16).max(128).optional(),
    /** Shared kiosk code: identifies the branch only. */
    kioskToken: z.string().trim().min(16).max(128).optional(),
    source: z.enum(['QR', 'KIOSK']).default('QR'),
  })
  .strict()
  .refine((value) => Boolean(value.qrToken) !== Boolean(value.kioskToken), {
    message: 'Send exactly one of qrToken or kioskToken',
    path: ['qrToken'],
  })
  .refine((value) => value.source !== 'QR' || Boolean(value.qrToken), {
    message: 'QR ordering requires a table QR token',
    path: ['qrToken'],
  });

export const createWebsiteOrderSchema = orderBaseSchema
  .extend({
    branchId: z.string().uuid(),
    source: z.literal('WEBSITE').default('WEBSITE'),
    /** Cash at the counter for now; the wallet is added when the payment flow lands. */
    paymentMethod: z.enum(['CASH']).default('CASH'),
  })
  .strict();

export type CreateWebsiteOrderInput = z.infer<typeof createWebsiteOrderSchema>;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type CreatePublicOrderInput = z.infer<typeof createPublicOrderSchema>;
export type OrderItemInput = z.infer<typeof orderItemInputSchema>;

export const transitionOrderSchema = z
  .object({
    to: z.enum(ORDER_STATUSES),
    reason: z.string().trim().max(280).optional(),
    expectedVersion: z.number().int().min(1).optional(),
    managerPin: z
      .string()
      .trim()
      .regex(/^[0-9]{4,8}$/, 'PIN must be 4 to 8 digits')
      .optional(),
  })
  .strict();

export type TransitionOrderInput = z.infer<typeof transitionOrderSchema>;

export const updateItemStatusSchema = z
  .object({
    status: z.enum(['IN_PREP', 'READY', 'SERVED', 'CANCELLED']),
  })
  .strict();

export const listOrdersQuerySchema = z
  .object({
    branchId: z.string().uuid(),
    status: z
      .string()
      .optional()
      .transform((value) =>
        value
          ? value
              .split(',')
              .map((entry) => entry.trim().toUpperCase())
              .filter((entry): entry is (typeof ORDER_STATUSES)[number] =>
                (ORDER_STATUSES as readonly string[]).includes(entry),
              )
          : undefined,
      ),
    since: z.string().datetime().optional(),
    station: z.enum(['KITCHEN', 'BAR', 'BAKERY', 'NONE']).optional(),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
