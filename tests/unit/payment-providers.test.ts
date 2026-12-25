import { describe, expect, it } from 'vitest';
import {
  counterProvider,
  getPaymentProvider,
  listPaymentProviders,
  registerPaymentProvider,
} from '@/server/payments/provider';
import { AppError } from '@/server/errors';

describe('payment provider registry', () => {
  it('registers the counter provider and reports it', () => {
    expect(getPaymentProvider('counter').label).toBe('Counter');
    expect(listPaymentProviders()).toContainEqual({ id: 'counter', label: 'Counter', requiresRedirect: false });
  });

  it('refuses a provider that is not registered', () => {
    expect(() => getPaymentProvider('online')).toThrow(AppError);
  });

  it('lets a second provider register without touching the counter one', () => {
    registerPaymentProvider({
      id: 'online',
      label: 'Test online',
      requiresRedirect: true,
      async createIntent(request) {
        return {
          provider: 'online',
          reference: `online:${request.orderId}`,
          state: 'PENDING',
          redirectUrl: 'https://example.test/pay',
        };
      },
      async readIntent(reference) {
        return { provider: 'online', reference, state: 'SETTLED', redirectUrl: null };
      },
      async refund(reference) {
        return { provider: 'online', reference, state: 'SETTLED', redirectUrl: null };
      },
    });

    expect(getPaymentProvider('online').requiresRedirect).toBe(true);
    expect(counterProvider.requiresRedirect).toBe(false);
  });

  it('creates a counter intent that never redirects', async () => {
    const intent = await counterProvider.createIntent({
      tenantId: 't',
      branchId: 'b',
      orderId: 'o',
      amountMinor: 1000,
      currency: 'EGP',
      idempotencyKey: 'k',
    });
    expect(intent.state).toBe('PENDING');
    expect(intent.redirectUrl).toBeNull();
  });
});
