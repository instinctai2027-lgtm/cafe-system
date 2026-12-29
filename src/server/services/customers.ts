import { and, asc, desc, eq, ilike, or, sql } from 'drizzle-orm';
import type { Database } from '@/db';
import { customers, orders } from '@/db/schema';
import { errors } from '@/server/errors';
import { requirePermission, type Permission } from '@/server/auth/permissions';
import type { SessionActor } from '@/server/auth/session';
import { resolveTenantScope } from '@/server/auth/actor';
import '@/lib/ids';
import { randomInt } from 'node:crypto';

/**
 * Customer accounts.
 *
 * A customer is not a staff account: no role, no branch, no staff session. The
 * only thing that ties a customer to the shop is the normalized phone number and
 * a barcode, and both are unique inside one organisation - two branches of the
 * same cafe must see the same customer, and two cafes must never see each
 * other's.
 *
 * Everything here is server-side. The cashier's screen may suggest a customer,
 * but the order service is what decides whether the link is valid.
 */

const EGYPT_MOBILE = /^1[0125]\d{8}$/;

/**
 * One canonical form for an Egyptian mobile number: +20 1XXXXXXXXX.
 *
 * Accepts what people actually type: 01234567890, 1234567890, 201234567890,
 * 00201234567890, +20 123 456 7890, with spaces, dashes or brackets anywhere.
 * Anything that is not an Egyptian mobile number is refused rather than guessed
 * at, because a wrong number is a customer who can never be found again.
 */
export function normalizeEgyptianPhone(raw: string): string | null {
  const digits = raw.replace(/[^\d+]/g, '').replace(/^\+/, '');
  if (digits.length === 0) return null;

  let national: string;
  if (digits.startsWith('0020')) national = digits.slice(4);
  else if (digits.startsWith('20')) national = digits.slice(2);
  else if (digits.startsWith('0')) national = digits.slice(1);
  else national = digits;

  if (national.startsWith('0')) national = national.slice(1);
  if (!EGYPT_MOBILE.test(national)) return null;
  return `+20${national}`;
}

/**
 * A phone from anywhere, in E.164 form.
 *
 * The shop's own numbers are Egyptian and are stored the way the rest of the app
 * expects (+20...). A visitor's number is not guessed into that shape: a +44
 * number stays +44, and a number that is neither an Egyptian mobile nor a
 * plausible international one is refused rather than mangled into somebody
 * else's number.
 */
export function normalizePhone(raw: string): string | null {
  const egyptian = normalizeEgyptianPhone(raw);
  if (egyptian) return egyptian;

  const trimmed = raw.trim();
  const digits = trimmed.replace(/[^\d]/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  // An international number is written with its country code, either as +44... or
  // 0044...; anything else is a local number we cannot place, so it is refused.
  if (trimmed.startsWith('+')) return `+${digits}`;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  return null;
}

/** How a phone is shown back to a person: 0101 234 5678, or as stored abroad. */
export function formatEgyptianPhone(normalized: string): string {
  const national = normalized.replace(/^\+20/, '');
  if (national.length !== 10) return normalized;
  return `0${national.slice(0, 3)} ${national.slice(3, 6)} ${national.slice(6)}`;
}

/**
 * The barcode a customer shows at the counter.
 *
 * Random, not derived from the phone: a barcode photographed or shared must not
 * hand out the phone number, and it must not be guessable into another
 * customer's account.
 */
/**
 * A customer's barcode.
 *
 * It is the identity a cashier types or scans at the counter, and the counter's
 * field takes digits only, so the barcode is eight digits and nothing else - a
 * code with letters in it could never be typed back in. Random, not derived from
 * the phone, so a photographed code does not hand out a phone number; the first
 * digit is never zero, so the length never shrinks when it is read as a number.
 * Two customers cannot share one (unique index), and a customer can replace
 * theirs if it leaks.
 *
 * Barcodes minted before this are longer and carry letters. They keep working:
 * every lookup matches the column exactly, so nothing has to be migrated.
 */
export const BARCODE_DIGITS = 8;

/** Postgres' unique-violation code, which is how a barcode clash shows up. */
function isUniqueViolation(caught: unknown): boolean {
  const code = (caught as { code?: string } | null)?.code;
  return code === '23505' || code === '23505'.toString();
}

function newBarcode(): string {
  let out = '';
  for (let index = 0; index < BARCODE_DIGITS; index += 1) {
    const digit = index === 0 ? randomInt(1, 10) : randomInt(0, 10);
    out += String(digit);
  }
  return out;
}

/**
 * Replaces a customer's barcode.
 *
 * The old one stops working immediately: every lookup goes through the column,
 * so there is nothing cached to expire. The change is audited by the caller.
 */
export async function rotateCustomerBarcode(
  db: Database,
  params: { tenantId: string; customerId: string },
): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const barcode = newBarcode();
    try {
      const updated = await db
        .update(customers)
        .set({ barcode, updatedAt: new Date() })
        .where(and(eq(customers.tenantId, params.tenantId), eq(customers.id, params.customerId)))
        .returning({ barcode: customers.barcode });
      if (updated[0]) return updated[0].barcode;
    } catch (caught) {
      // Eight digits collide eventually; another customer holding this one is
      // the only failure worth retrying, and the next number is as good.
      if (!isUniqueViolation(caught)) throw caught;
    }
  }
  throw errors.internal('The barcode could not be replaced.');
}

export interface CustomerView {
  readonly id: string;
  readonly name: string;
  /** Null when the customer chose not to leave a number. */
  readonly phone: string | null;
  readonly phoneDisplay: string | null;
  readonly barcode: string;
  readonly status: 'ACTIVE' | 'SUSPENDED';
  readonly createdAt: string;
}

function toView(row: typeof customers.$inferSelect): CustomerView {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    phoneDisplay: row.phone ? formatEgyptianPhone(row.phone) : null,
    barcode: row.barcode,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
  };
}

function assertCan(actor: SessionActor, permission: Permission): void {
  requirePermission(actor, permission);
}

/**
 * Search by phone (full or partial), name or barcode.
 *
 * The cashier types a number and has to see the right person in one glance, so
 * the phone is matched on its national form as well as the stored +20 form.
 */
export async function searchCustomers(
  db: Database,
  params: { actor: SessionActor; query: string; limit?: number },
): Promise<CustomerView[]> {
  assertCan(params.actor, 'customer:read');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const limit = Math.min(Math.max(params.limit ?? 8, 1), 25);

  const raw = params.query.trim();
  if (raw.length === 0) return [];

  const digits = raw.replace(/[^\d]/g, '');
  const national = digits.length > 0 ? normalizePhone(raw) : null;
  const conditions = [eq(customers.tenantId, tenantId)];

  const matches = [
    ilike(customers.name, `%${raw}%`),
    ilike(customers.barcode, `${raw.toUpperCase()}%`),
    ilike(customers.barcode, `${raw}%`),
  ];
  if (national) matches.push(eq(customers.phone, national));
  // Rows with no number simply never match a phone search; the name and barcode
  // clauses above still find them.
  if (digits.length >= 3) {
    // A partial number: 0101 finds 0101 234 5678 by its tail.
    const tail = digits.replace(/^0+/, '').replace(/^20/, '');
    matches.push(ilike(customers.phone, `%${tail}%`));
  }

  const rows = await db
    .select()
    .from(customers)
    .where(and(...conditions, or(...matches)))
    .orderBy(asc(customers.name))
    .limit(limit);
  return rows.map(toView);
}

export async function getCustomer(
  db: Database,
  params: { actor: SessionActor; customerId: string },
): Promise<CustomerView> {
  assertCan(params.actor, 'customer:read');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const rows = await db
    .select()
    .from(customers)
    .where(and(eq(customers.tenantId, tenantId), eq(customers.id, params.customerId)))
    .limit(1);
  const row = rows[0];
  if (!row) throw errors.notFound('Customer not found.');
  return toView(row);
}

export async function findByBarcode(
  db: Database,
  params: { actor: SessionActor; barcode: string },
): Promise<CustomerView> {
  assertCan(params.actor, 'customer:read');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const rows = await db
    .select()
    .from(customers)
    .where(and(eq(customers.tenantId, tenantId), eq(customers.barcode, params.barcode.trim().toUpperCase())))
    .limit(1);
  const row = rows[0];
  if (!row) throw errors.notFound('No customer carries that barcode.');
  return toView(row);
}

/**
 * Creates a customer, or refuses because the number is already somebody's.
 *
 * The refusal names the existing customer in its details, so the cashier's screen
 * can offer "this is them" instead of leaving the person to guess why a number
 * will not save.
 */
export async function createCustomer(
  db: Database,
  params: { actor: SessionActor; name: string; phone?: string | null },
): Promise<CustomerView> {
  assertCan(params.actor, 'customer:create');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);

  const name = params.name.trim();
  if (name.length < 2) throw errors.customerNameInvalid();
  /**
   * A number is optional, a name is not.
   *
   * A visitor who will not give a number, or a regular the cashier knows by name,
   * still gets a record: without one the till has nowhere to keep them, and the
   * next visit starts from nothing. A number that is given is normalised the same
   * way as before, and still has to be unique.
   */
  const rawPhone = params.phone?.trim() ?? '';
  const phone = rawPhone.length === 0 ? null : normalizePhone(rawPhone);
  if (rawPhone.length > 0 && !phone) throw errors.customerPhoneInvalid();

  const existing = phone
    ? await db
        .select()
        .from(customers)
        .where(and(eq(customers.tenantId, tenantId), eq(customers.phone, phone)))
        .limit(1)
    : [];
  if (existing[0]) {
    throw errors.customerExists('This number already has an account.', [
      { field: 'customerId', message: existing[0].id },
      { field: 'customerName', message: existing[0].name },
    ]);
  }

  // The barcode is random, so a collision is possible in principle; retry a few
  // times rather than failing a cashier because of a birthday paradox.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      const inserted = await db
        .insert(customers)
        .values({
          tenantId,
          phone,
          name,
          barcode: newBarcode(),
          createdByUserId: params.actor.userId,
        })
        .returning();
      const row = inserted[0];
      if (row) return toView(row);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === '23505') {
        const constraint = (error as { constraint?: string }).constraint ?? '';
        if (constraint.includes('phone')) {
          throw errors.customerExists();
        }
        continue;
      }
      throw error;
    }
  }
  throw errors.internal('Could not create the customer. Try again.');
}

/**
 * What the order service calls to check a link before it writes an order.
 *
 * Returns the customer so the order can keep the name and phone as they were at
 * the moment of sale: a receipt must not change because somebody later corrects a
 * spelling on the account.
 */
export async function assertCustomerLink(
  db: Database,
  params: { actor: SessionActor; tenantId: string; customerId: string },
): Promise<{ id: string; name: string; phone: string | null }> {
  const rows = await db
    .select({ id: customers.id, name: customers.name, phone: customers.phone, status: customers.status })
    .from(customers)
    .where(and(eq(customers.tenantId, params.tenantId), eq(customers.id, params.customerId)))
    .limit(1);
  const row = rows[0];
  if (!row) {
    throw errors.validation('That customer is not in this organisation.', [
      { field: 'customerId', message: params.customerId },
    ]);
  }
  if (row.status === 'SUSPENDED') {
    throw errors.forbidden('This customer account is suspended.');
  }
  return { id: row.id, name: row.name, phone: row.phone ?? null };
}

/** The customers a person has ordered for, most recent first. */
export async function listCustomerOrders(
  db: Database,
  params: { actor: SessionActor; customerId: string; limit?: number },
) {
  assertCan(params.actor, 'customer:read');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const rows = await db
    .select({
      id: orders.id,
      orderNumber: orders.orderNumber,
      branchId: orders.branchId,
      status: orders.status,
      totalMinor: orders.totalMinor,
      currency: orders.currency,
      placedAt: orders.placedAt,
    })
    .from(orders)
    .where(and(eq(orders.tenantId, tenantId), eq(orders.customerId, params.customerId)))
    .orderBy(desc(orders.placedAt))
    .limit(Math.min(params.limit ?? 20, 50));
  return rows.map((row) => ({ ...row, placedAt: row.placedAt?.toISOString() ?? null }));
}

/** Used by the seed and by tests: how many customers this tenant has. */
export async function countCustomers(db: Database, tenantId: string): Promise<number> {
  const rows = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(customers)
    .where(eq(customers.tenantId, tenantId));
  return rows[0]?.count ?? 0;
}
