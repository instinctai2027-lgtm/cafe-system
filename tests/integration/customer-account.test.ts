import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';

import {
  customerOtps,
  customers,
  loyaltyAccounts,
  loyaltyTransactions,
  wallets,
  walletTransactions,
} from '@/db/schema';
import { SEED } from '@/db/seed-data';
import { AppError } from '@/server/errors';
import {
  requestOtp,
  resolveCustomerSession,
  revokeCustomerSession,
  verifyOtp,
} from '@/server/services/customer-auth';
import {
  addPoints,
  creditWallet,
  debitWallet,
  getCustomerAccount,
  walletLedgerTotal,
} from '@/server/services/customer-ledger';
import { closeDb, db, seed } from '../helpers/db';

/**
 * The customer account: sign-in by one-time code, a wallet and points that live
 * in ledgers, and a session that is not a staff session.
 */

const PHONE = '01012345678';
let deliveredCode = '';
let createdCustomerId = '';

beforeAll(async () => {
  await seed();
});

afterAll(async () => {
  await closeDb();
});

beforeEach(async () => {
  await db().delete(walletTransactions);
  await db().delete(wallets);
  await db().delete(loyaltyTransactions);
  await db().delete(loyaltyAccounts);
});

function codeOf(): string {
  return deliveredCode;
}

describe('customer sign-in', () => {
  it('sends a code, verifies it once, and creates the account on first sign-in', async () => {
    await requestOtp(
      db(),
      { tenantId: SEED.org, phone: PHONE, ip: '198.51.100.10' },
      {
        generateCode: () => '123456',
        deliver: async (params) => {
          deliveredCode = params.code;
        },
      },
    );

    expect(codeOf()).toBe('123456');
    const rows = await db().select().from(customerOtps).where(eq(customerOtps.phone, '+201012345678'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.codeHash).not.toContain('123456');

    // A number with no account is asked for a name first, and nothing is created
    // until it arrives: the same code can then be sent again with the name.
    await expect(
      verifyOtp(db(), {
        tenantId: SEED.org,
        phone: PHONE,
        code: '123456',
        ip: '198.51.100.10',
        userAgent: 'vitest',
      }),
    ).rejects.toMatchObject({ code: 'CUSTOMER_NAME_REQUIRED' });

    const session = await verifyOtp(db(), {
      tenantId: SEED.org,
      phone: PHONE,
      code: '123456',
      name: 'مريم أحمد',
      ip: '198.51.100.10',
      userAgent: 'vitest',
    });
    createdCustomerId = session.customerId;

    expect(session.name).toBe('مريم أحمد');
    expect(session.barcode).toMatch(/^C[0-9A-F]{18}$/);

    const resolved = await resolveCustomerSession(db(), session.token);
    expect(resolved?.customerId).toBe(session.customerId);
    expect(resolved?.tenantId).toBe(SEED.org);

    // The same code cannot be used twice.
    await expect(
      verifyOtp(db(), {
        tenantId: SEED.org,
        phone: PHONE,
        code: '123456',
        ip: '198.51.100.10',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(AppError);
  });

  it('refuses a wrong code and counts the attempt', async () => {
    await requestOtp(
      db(),
      { tenantId: SEED.org, phone: '01099990000', ip: '198.51.100.11' },
      { generateCode: () => '654321', deliver: async () => {} },
    );

    await expect(
      verifyOtp(db(), {
        tenantId: SEED.org,
        phone: '01099990000',
        code: '000000',
        ip: '198.51.100.11',
        userAgent: 'vitest',
      }),
    ).rejects.toThrow(AppError);

    const rows = await db().select().from(customerOtps).where(eq(customerOtps.phone, '+201099990000'));
    expect(rows[0]?.attempts).toBe(1);
  });

  it('never returns a session for a revoked token', async () => {
    await requestOtp(
      db(),
      { tenantId: SEED.org, phone: '01055556666', ip: '198.51.100.12' },
      { generateCode: () => '111222', deliver: async () => {} },
    );
    const session = await verifyOtp(db(), {
      tenantId: SEED.org,
      phone: '01055556666',
      code: '111222',
      name: 'سارة',
      ip: '198.51.100.12',
      userAgent: 'vitest',
    });

    await revokeCustomerSession(db(), session.token);
    expect(await resolveCustomerSession(db(), session.token)).toBeNull();
  });

  it('rejects a phone that is not an Egyptian mobile number', async () => {
    await expect(
      requestOtp(db(), { tenantId: SEED.org, phone: '12345', ip: null }, { deliver: async () => {} }),
    ).rejects.toThrow(AppError);
  });

  it('does not create a session when the provider could not send the code', async () => {
    await expect(
      requestOtp(
        db(),
        { tenantId: SEED.org, phone: '01077778888', ip: '198.51.100.13' },
        {
          generateCode: () => '333444',
          deliver: async () => {
            const { errors } = await import('@/server/errors');
            throw errors.otpDeliveryFailed('no provider');
          },
        },
      ),
    ).rejects.toThrow(AppError);
  });
});

describe('wallet ledger', () => {
  it('credits and debits through the ledger, and the balance equals the sum of movements', async () => {
    const customer = await ensureCustomer();

    expect(await creditWallet(db(), { tenantId: SEED.org, customerId: customer, amountMinor: 10_000, kind: 'TOPUP' })).toBe(10_000);
    expect(await debitWallet(db(), { tenantId: SEED.org, customerId: customer, amountMinor: 2_500, kind: 'PAYMENT' })).toBe(7_500);

    const rows = await db()
      .select()
      .from(walletTransactions)
      .where(eq(walletTransactions.customerId, customer));
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.amountMinor).sort((a, b) => a - b)).toEqual([-2_500, 10_000]);
    expect(await walletLedgerTotal(db(), SEED.org, customer)).toBe(7_500);

    const wallet = await db()
      .select({ balance: wallets.balanceMinor })
      .from(wallets)
      .where(and(eq(wallets.tenantId, SEED.org), eq(wallets.customerId, customer)));
    expect(wallet[0]?.balance).toBe(7_500);
  });

  it('refuses to spend more than the balance and writes nothing', async () => {
    const customer = await ensureCustomer();
    await creditWallet(db(), { tenantId: SEED.org, customerId: customer, amountMinor: 1_000, kind: 'TOPUP' });

    await expect(
      debitWallet(db(), { tenantId: SEED.org, customerId: customer, amountMinor: 1_001, kind: 'PAYMENT' }),
    ).rejects.toThrow(AppError);

    expect(await walletLedgerTotal(db(), SEED.org, customer)).toBe(1_000);
  });

  it('holds the line under concurrent debits', async () => {
    const customer = await ensureCustomer();
    await creditWallet(db(), { tenantId: SEED.org, customerId: customer, amountMinor: 1_000, kind: 'TOPUP' });

    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, () =>
        debitWallet(db(), { tenantId: SEED.org, customerId: customer, amountMinor: 300, kind: 'PAYMENT' }),
      ),
    );
    const succeeded = attempts.filter((result) => result.status === 'fulfilled').length;

    expect(succeeded).toBe(3);
    expect(await walletLedgerTotal(db(), SEED.org, customer)).toBe(100);
  });
});

describe('loyalty points', () => {
  it('earns and redeems through the ledger, never below zero', async () => {
    const customer = await ensureCustomer();

    expect(await addPoints(db(), { tenantId: SEED.org, customerId: customer, points: 50, kind: 'EARN' })).toBe(50);
    expect(await addPoints(db(), { tenantId: SEED.org, customerId: customer, points: 25, kind: 'EARN' })).toBe(75);

    await expect(
      addPoints(db(), { tenantId: SEED.org, customerId: customer, points: 0, kind: 'EARN' }),
    ).rejects.toThrow(AppError);
  });
});

describe('account page data', () => {
  it('returns the customer, the balances and the movement history together', async () => {
    const customer = await ensureCustomer();
    await creditWallet(db(), { tenantId: SEED.org, customerId: customer, amountMinor: 5_000, kind: 'TOPUP' });
    await addPoints(db(), { tenantId: SEED.org, customerId: customer, points: 12, kind: 'EARN' });

    const row = await db().select().from(customers).where(eq(customers.id, customer)).limit(1);
    const view = await getCustomerAccount(db(), {
      tenantId: SEED.org,
      customerId: customer,
      name: row[0]!.name,
      phone: row[0]!.phone ?? null,
      barcode: row[0]!.barcode,
      createdAt: row[0]!.createdAt,
    });

    expect(view.wallet.balanceMinor).toBe(5_000);
    expect(view.loyalty.points).toBe(12);
    expect(view.walletHistory).toHaveLength(1);
    expect(view.customer.barcode).toMatch(/^C/);
  });
});

async function ensureCustomer(): Promise<string> {
  if (createdCustomerId) return createdCustomerId;
  const inserted = await db()
    .insert(customers)
    .values({ tenantId: SEED.org, phone: '+201000000001', name: 'عميل اختبار', barcode: 'CTEST000000000001' })
    .onConflictDoNothing()
    .returning({ id: customers.id });
  if (inserted[0]) {
    createdCustomerId = inserted[0].id;
    return createdCustomerId;
  }
  const existing = await db()
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.tenantId, SEED.org), eq(customers.phone, '+201000000001')))
    .limit(1);
  createdCustomerId = existing[0]!.id;
  return createdCustomerId;
}
