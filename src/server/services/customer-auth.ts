import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { and, desc, eq, gt, isNull, sql } from 'drizzle-orm';

import type { Database } from '@/db';
import { customerOtps, customerSessions, customers } from '@/db/schema';
import { hashSecret, verifySecret } from '@/server/auth/password';
import { errors } from '@/server/errors';
import { enforceRateLimit } from '@/server/http/rate-limit';
import { sendMessage } from '@/server/messaging/channel';
import { normalizeEgyptianPhone } from '@/server/services/customers';

/**
 * Customer sign-in: an Egyptian mobile number and a one-time code.
 *
 * The customer is a different principal from a staff user, with a different
 * cookie, a different table of sessions, and no permission whatsoever inside the
 * staff app. Nothing here resolves a tenant from the request: the tenant comes
 * from the branch whose page the visitor is on, and the caller passes it in.
 *
 * The code is stored as a hash, expires, is consumed once, and every failure is
 * counted so a six-digit space cannot be walked.
 */

export const CUSTOMER_COOKIE = 'cms_customer';
export const CUSTOMER_SESSION_DAYS = 30;
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_MAX_ATTEMPTS = 5;

const OTP_LIMITS = {
  perPhone: { limit: 3, windowSeconds: 15 * 60 },
  perIp: { limit: 10, windowSeconds: 15 * 60 },
} as const;

export interface RequestOtpInput {
  readonly tenantId: string;
  readonly phone: string | null;
  readonly ip: string | null;
}

export interface RequestOtpDeps {
  /** Tests replace this; production uses six random digits. */
  readonly generateCode?: () => string;
  /** Tests replace this to observe delivery without a provider. */
  readonly deliver?: (params: { tenantId: string; phone: string; code: string }) => Promise<void>;
}

function defaultCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export async function requestOtp(
  db: Database,
  input: RequestOtpInput,
  deps: RequestOtpDeps = {},
): Promise<{ expiresAt: string }> {
  const phone = normalizeEgyptianPhone(input.phone ?? '');
  if (!phone) throw errors.customerPhoneInvalid();

  // A phone cannot ask for codes in a loop, and neither can one address.
  await enforceRateLimit(`otp:phone:${phone}`, OTP_LIMITS.perPhone, db);
  if (input.ip) await enforceRateLimit(`otp:ip:${input.ip}`, OTP_LIMITS.perIp, db);

  const code = (deps.generateCode ?? defaultCode)();
  const codeHash = await hashSecret(code);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  await db.insert(customerOtps).values({ tenantId: input.tenantId, phone, codeHash, expiresAt });

  const deliver =
    deps.deliver ??
    (async (params: { tenantId: string; phone: string; code: string }) => {
      const result = await sendMessage(db, {
        tenantId: params.tenantId,
        to: params.phone,
        text: `رمز الدخول إلى حسابك هو ${params.code}. صالح لمدة خمس دقائق، ولا تشاركه مع أحد.`,
      });
      if (result.outcome !== 'SENT') {
        throw errors.otpDeliveryFailed(
          result.outcome === 'SKIPPED'
            ? 'WhatsApp is not configured for this cafe yet, so no code could be sent.'
            : 'The message could not be sent. Try again in a moment.',
        );
      }
    });

  await deliver({ tenantId: input.tenantId, phone, code });

  return { expiresAt: expiresAt.toISOString() };
}

export interface VerifyOtpInput {
  readonly tenantId: string;
  readonly phone: string | null;
  readonly code: string;
  /** Asked for on the first sign-in of a phone that has no account yet. */
  readonly name?: string | null;
  readonly ip: string | null;
  readonly userAgent: string | null;
}

export interface CustomerSession {
  readonly token: string;
  readonly customerId: string;
  readonly tenantId: string;
  readonly name: string;
  readonly phone: string | null;
  readonly barcode: string;
  readonly expiresAt: string;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Finds the customer for a phone, creating the account on first sign-in. */
async function findOrCreateCustomer(
  db: Database,
  tenantId: string,
  phone: string,
  name: string,
): Promise<{ id: string; name: string; barcode: string }> {
  const existing = await db
    .select({ id: customers.id, name: customers.name, barcode: customers.barcode })
    .from(customers)
    .where(and(eq(customers.tenantId, tenantId), eq(customers.phone, phone)))
    .limit(1);
  if (existing[0]) return existing[0];

  const barcode = `C${randomBytes(9).toString('hex').toUpperCase()}`;
  const inserted = await db
    .insert(customers)
    .values({
      tenantId,
      phone,
      name,
      barcode,
    })
    .onConflictDoNothing({ target: [customers.tenantId, customers.phone] })
    .returning({ id: customers.id, name: customers.name, barcode: customers.barcode });

  if (inserted[0]) return inserted[0];

  // Somebody created the same phone between the select and the insert.
  const again = await db
    .select({ id: customers.id, name: customers.name, barcode: customers.barcode })
    .from(customers)
    .where(and(eq(customers.tenantId, tenantId), eq(customers.phone, phone)))
    .limit(1);
  if (!again[0]) throw errors.internal('The customer account could not be created.');
  return again[0];
}

export async function verifyOtp(db: Database, input: VerifyOtpInput): Promise<CustomerSession> {
  const phone = normalizeEgyptianPhone(input.phone ?? '');
  if (!phone) throw errors.customerPhoneInvalid();

  /**
   * A phone with no account yet needs a name before the account exists.
   *
   * The check sits after the code is verified and before it is consumed: a wrong
   * code still counts as an attempt and gets the code error, while a right code
   * leaves the door open for the screen to ask the name and send the same code
   * again. Nothing is created in between.
   */
  const typedName = input.name?.trim() ?? '';
  const known = await db
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.tenantId, input.tenantId), eq(customers.phone, phone)))
    .limit(1);

  const rows = await db
    .select()
    .from(customerOtps)
    .where(
      and(
        eq(customerOtps.tenantId, input.tenantId),
        eq(customerOtps.phone, phone),
        isNull(customerOtps.consumedAt),
        gt(customerOtps.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(customerOtps.createdAt))
    .limit(1);
  const otp = rows[0];
  if (!otp) throw errors.invalidCredentials('The code has expired. Request a new one.');

  if (otp.attempts >= OTP_MAX_ATTEMPTS) {
    throw errors.rateLimited('Too many attempts on this code. Request a new one.');
  }

  const [bumped] = await db
    .update(customerOtps)
    .set({ attempts: sql`${customerOtps.attempts} + 1` })
    .where(eq(customerOtps.id, otp.id))
    .returning({ attempts: customerOtps.attempts });

  if ((bumped?.attempts ?? 0) > OTP_MAX_ATTEMPTS) {
    throw errors.rateLimited('Too many attempts on this code. Request a new one.');
  }

  const matches = await verifySecret(input.code, otp.codeHash);
  if (!matches) throw errors.invalidCredentials('That code is not correct.');

  if (known.length === 0) {
    if (typedName.length < 2) throw errors.customerNameRequired();
    if (typedName.length > 120) throw errors.customerNameInvalid();
  }

  // Consume first: a code that verified once must never verify again, even if
  // two requests arrive together.
  const consumed = await db
    .update(customerOtps)
    .set({ consumedAt: new Date() })
    .where(and(eq(customerOtps.id, otp.id), isNull(customerOtps.consumedAt)))
    .returning({ id: customerOtps.id });
  if (!consumed[0]) throw errors.invalidCredentials('That code was already used.');

  const customer = await findOrCreateCustomer(db, input.tenantId, phone, typedName);

  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + CUSTOMER_SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.insert(customerSessions).values({
    tenantId: input.tenantId,
    customerId: customer.id,
    tokenHash: hashToken(token),
    expiresAt,
  });

  return {
    token,
    customerId: customer.id,
    tenantId: input.tenantId,
    name: customer.name,
    phone,
    barcode: customer.barcode,
    expiresAt: expiresAt.toISOString(),
  };
}

export interface ResolvedCustomer {
  readonly customerId: string;
  readonly tenantId: string;
  readonly name: string;
  /** Null when the customer never gave a number; they cannot sign in by code. */
  readonly phone: string | null;
  readonly barcode: string;
  readonly status: string;
  readonly createdAt: Date;
}

/** The customer behind a session cookie, or null. */
export async function resolveCustomerSession(
  db: Database,
  token: string,
): Promise<ResolvedCustomer | null> {
  const rows = await db
    .select({
      customerId: customers.id,
      tenantId: customers.tenantId,
      name: customers.name,
      phone: customers.phone,
      barcode: customers.barcode,
      status: customers.status,
      createdAt: customers.createdAt,
    })
    .from(customerSessions)
    .innerJoin(
      customers,
      and(eq(customers.id, customerSessions.customerId), eq(customers.tenantId, customerSessions.tenantId)),
    )
    .where(
      and(
        eq(customerSessions.tokenHash, hashToken(token)),
        isNull(customerSessions.revokedAt),
        gt(customerSessions.expiresAt, new Date()),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function revokeCustomerSession(db: Database, token: string): Promise<void> {
  await db
    .update(customerSessions)
    .set({ revokedAt: new Date() })
    .where(eq(customerSessions.tokenHash, hashToken(token)));
}

export function serializeCustomerCookie(token: string, expiresAt: Date): string {
  const parts = [
    `${CUSTOMER_COOKIE}=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Expires=${expiresAt.toUTCString()}`,
    `Max-Age=${Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000))}`,
  ];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  return parts.join('; ');
}

export function serializeClearedCustomerCookie(): string {
  const parts = [`${CUSTOMER_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (process.env.NODE_ENV === 'production') parts.push('Secure');
  return parts.join('; ');
}

/** Constant-time compare for two hex digests of equal length. */
export function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length === right.length && timingSafeEqual(left, right);
}
