import { describe, expect, it } from 'vitest';

import { toAppError } from '@/server/http/api';

/**
 * What a screen is told when the database refuses a write.
 *
 * A rule the database enforces is not a crash: the person at the counter gets a
 * sentence they can act on, in their own language, instead of a 500.
 */
describe('database refusals', () => {
  it('reports a check constraint as a validation problem', () => {
    const error = toAppError(Object.assign(new Error('new row violates check constraint'), {
      code: '23514',
      constraint: 'modifier_groups_required_has_min',
    }));
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.status).toBe(422);
  });

  it('reports a duplicate as a conflict', () => {
    const error = toAppError(Object.assign(new Error('duplicate key'), { code: '23505', constraint: 'modifier_groups_tenant_name_uq' }));
    expect(error.code).toBe('CONFLICT');
    expect(error.status).toBe(409);
  });

  it('reports a missing reference as a validation problem', () => {
    const error = toAppError(Object.assign(new Error('foreign key'), { code: '23503' }));
    expect(error.code).toBe('VALIDATION_ERROR');
  });

  it('finds the database rule inside the driver wrapper', () => {
    // Drizzle wraps the driver error, so the SQLSTATE is on the cause: a duplicate
    // SKU came back as a 500 until this walked the chain.
    const wrapped = Object.assign(new Error('Failed query'), {
      cause: Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
        constraint: 'products_tenant_sku_uq',
      }),
    });
    const error = toAppError(wrapped);
    expect(error.code).toBe('CONFLICT');
    expect(error.status).toBe(409);
  });

  it('still reports an unknown failure as an internal error', () => {
    expect(toAppError(new Error('boom')).code).toBe('INTERNAL');
  });
});
