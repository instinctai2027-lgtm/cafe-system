import { z } from 'zod';
import { ORDER_SOURCES, ORDER_STATUSES, SERVICE_TYPES, STATIONS } from '@/lib/orders/types';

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

/**
 * Editing an order that is already sent.
 *
 * Same items shape as creation, so the till sends what it already builds. The
 * optional `version` is the order's version when the screen opened it: if another
 * till edited the same bill in between, the edit is refused instead of quietly
 * overwriting somebody else's change.
 */
export const editOrderSchema = z
  .object({
    items: z.array(orderItemInputSchema).min(1).max(60),
    notes: z.string().trim().max(500).nullable().optional(),
    expectedTotalMinor: z.number().int().min(0).nullable().optional(),
    version: z.number().int().min(1).optional(),
    /**
     * Approval for the money an edit gives back.
     *
     * Shrinking a bill that was already paid returns cash to the customer, so the
     * server asks for a manager PIN the same way a refund does. Growing the bill
     * never needs one - nothing leaves the drawer.
     */
    managerPin: z
      .string()
      .trim()
      .regex(/^[0-9]{4,8}$/, 'PIN must be 4 to 8 digits')
      .optional(),
    refundReason: z.string().trim().max(280).optional(),
  })
  .strict();

export type EditOrderInput = z.infer<typeof editOrderSchema>;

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
    /**
     * How the customer is paying on their own page.
     *
     * CARD is a placeholder in this build: no gateway is connected, so the choice
     * is kept and the money is taken at the counter.
     */
    paymentMethod: z.enum(['CASH', 'WALLET', 'CARD']).default('CASH'),
    /** A manager-issued code the customer typed on the checkout. */
    discountCode: z.string().trim().max(40).nullable().optional(),
    /** Points the customer chose to spend; the server caps them. */
    pointsToRedeem: z.number().int().min(0).max(1_000_000).nullable().optional(),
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
    // Delivery is one act for the whole order: a station starts and finishes
    // lines, it never hands one cup over on its own.
    status: z.enum(['IN_PREP', 'READY', 'CANCELLED']),
  })
  .strict();

export const updateStationStatusSchema = z
  .object({
    station: z.enum(STATIONS),
    status: z.enum(['IN_PREP', 'READY']),
    /**
     * Approval for putting a finished ticket back on the board.
     *
     * Finishing a ticket is the station's own call. Un-finishing it moves work
     * the pass has already handed over, so the server asks a manager to sign it.
     */
    managerPin: z
      .string()
      .trim()
      .regex(/^[0-9]{4,8}$/, 'PIN must be 4 to 8 digits')
      .optional(),
    reason: z.string().trim().max(280).optional(),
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
    /** Orders every station has finished and nobody has handed over yet. */
    readyToDeliver: z
      .string()
      .optional()
      .transform((value) => value === '1' || value === 'true'),
    /** Orders that still owe money, whatever their status says. */
    outstanding: z
      .string()
      .optional()
      .transform((value) => value === '1' || value === 'true'),
    station: z
      .string()
      .optional()
      .transform((value) =>
        value
          ? value
              .split(',')
              .map((entry) => entry.trim().toUpperCase())
              .filter((entry): entry is (typeof STATIONS)[number] =>
                (STATIONS as readonly string[]).includes(entry),
              )
          : undefined,
      ),
    limit: z.coerce.number().int().min(1).max(100).default(50),
  })
  .strict();
