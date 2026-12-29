import { z } from 'zod';
import { PAYMENT_METHODS } from '@/lib/orders/types';

export const recordPaymentSchema = z
  .object({
    method: z.enum(PAYMENT_METHODS),
    amountMinor: z.number().int().positive().max(100_000_000),
    externalRef: z.string().trim().max(128).nullable().optional(),
    shiftId: z.string().uuid().nullable().optional(),
    /**
     * What the customer handed over, for a cash sale.
     *
     * Only the change is derived from it: the payment itself is the amount owed,
     * so a till that types the wrong figure cannot turn a 100 into a 200 sale.
     */
    receivedMinor: z.number().int().min(0).max(100_000_000).nullable().optional(),
  })
  .strict();

export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;

export const refundPaymentSchema = z
  .object({
    amountMinor: z.number().int().positive().max(100_000_000),
    managerPin: z
      .string()
      .trim()
      .regex(/^[0-9]{4,8}$/, 'PIN must be 4 to 8 digits'),
    reason: z.string().trim().max(280).optional(),
  })
  .strict();

export const openShiftSchema = z
  .object({
    branchId: z.string().uuid(),
    openingFloatMinor: z.number().int().min(0).max(10_000_000),
  })
  .strict();

export const closeShiftSchema = z
  .object({
    countedCashMinor: z.number().int().min(0).max(100_000_000),
    managerPin: z
      .string()
      .trim()
      .regex(/^[0-9]{4,8}$/, 'PIN must be 4 to 8 digits')
      .optional(),
    /** Required when the drawer does not match, so a shortage is explained. */
    varianceReason: z.string().trim().min(3).max(280).optional(),
    /**
     * Why a drawer is being closed while bills are still open.
     *
     * A normal close is refused while anything is owed. Getting past that needs a
     * manager or owner PIN and this sentence saying why, so the shift is never
     * closed over an unpaid table by accident or without a name attached to it.
     */
    overrideReason: z.string().trim().min(3).max(280).optional(),
  })
  .strict();

export const cashMovementSchema = z
  .object({
    kind: z.enum(['EXPENSE', 'WITHDRAWAL', 'DEPOSIT']),
    amountMinor: z.number().int().positive().max(100_000_000),
    reason: z.string().trim().min(3).max(280),
  })
  .strict();

export type CashMovementInput = z.infer<typeof cashMovementSchema>;

export type RefundPaymentInput = z.infer<typeof refundPaymentSchema>;
export type OpenShiftInput = z.infer<typeof openShiftSchema>;
export type CloseShiftInput = z.infer<typeof closeShiftSchema>;
