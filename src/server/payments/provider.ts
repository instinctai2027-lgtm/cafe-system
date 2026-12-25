/**
 * Payment provider boundary.
 *
 * The product settles at the counter today, and that is the only adapter that
 * exists. The interface is here so an online provider can be added without
 * touching the order, shift or receipt code: a provider turns an amount into a
 * payment reference, reports whether it is settled, and can reverse itself.
 *
 * Nothing in this file talks to a network. Adding a real provider means writing
 * a second adapter and registering it; it also means money leaving the customer's
 * account before the order is paid, which is a decision the cafe has to make, not
 * a technical detail.
 */

import { errors } from '@/server/errors';

export type ProviderId = 'counter' | 'online';

export interface PaymentIntentRequest {
  readonly tenantId: string;
  readonly branchId: string;
  readonly orderId: string;
  readonly amountMinor: number;
  readonly currency: string;
  /** Passed through from the cashier so a retry cannot create two intents. */
  readonly idempotencyKey: string;
}

export type PaymentIntentState = 'PENDING' | 'SETTLED' | 'FAILED' | 'CANCELLED';

export interface PaymentIntent {
  readonly provider: ProviderId;
  readonly reference: string;
  readonly state: PaymentIntentState;
  /** Where to send the customer when the provider hosts the payment page. */
  readonly redirectUrl: string | null;
}

export interface PaymentProvider {
  readonly id: ProviderId;
  /** Human name for the receipt and the audit trail. */
  readonly label: string;
  /** True when the customer leaves the app to pay. */
  readonly requiresRedirect: boolean;
  createIntent(request: PaymentIntentRequest): Promise<PaymentIntent>;
  readIntent(reference: string): Promise<PaymentIntent>;
  refund(reference: string, amountMinor: number): Promise<PaymentIntent>;
}

/** Pay at the counter: the cashier takes the money, nothing to redirect to. */
export const counterProvider: PaymentProvider = {
  id: 'counter',
  label: 'Counter',
  requiresRedirect: false,
  async createIntent(request) {
    return {
      provider: 'counter',
      reference: `counter:${request.orderId}:${request.idempotencyKey}`,
      state: 'PENDING',
      redirectUrl: null,
    };
  },
  async readIntent(reference) {
    // The counter settles when the cashier records the payment, not before.
    return { provider: 'counter', reference, state: 'PENDING', redirectUrl: null };
  },
  async refund(reference) {
    // A counter refund is cash back at the till; it is recorded as a refund row.
    return { provider: 'counter', reference, state: 'SETTLED', redirectUrl: null };
  },
};

const providers = new Map<ProviderId, PaymentProvider>([['counter', counterProvider]]);

export function registerPaymentProvider(provider: PaymentProvider): void {
  providers.set(provider.id, provider);
}

export function getPaymentProvider(id: ProviderId): PaymentProvider {
  const provider = providers.get(id);
  if (!provider) throw errors.validation(`No payment provider is registered for "${id}".`);
  return provider;
}

export function listPaymentProviders(): { id: ProviderId; label: string; requiresRedirect: boolean }[] {
  return [...providers.values()].map((provider) => ({
    id: provider.id,
    label: provider.label,
    requiresRedirect: provider.requiresRedirect,
  }));
}
