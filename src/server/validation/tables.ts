import { z } from 'zod';

/**
 * Freeing a table by hand.
 *
 * The PIN is optional in the schema because the first call is expected without
 * one: the service answers with MANAGER_APPROVAL_REQUIRED and names the open
 * order, and the screen asks for the PIN only then.
 */
export const freeTableSchema = z
  .object({
    managerPin: z
      .string()
      .trim()
      .regex(/^[0-9]{4,8}$/, 'PIN must be 4 to 8 digits')
      .optional(),
    note: z.string().trim().max(280).optional(),
  })
  .strict();

export type FreeTableSchemaInput = z.infer<typeof freeTableSchema>;
