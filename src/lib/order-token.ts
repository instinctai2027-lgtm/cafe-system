import { createHmac } from 'node:crypto';

/**
 * The token on a printed receipt that opens one order's status page.
 *
 * It carries the order id and a signature over it, so the page can find the
 * order without a database column and without letting anybody walk the id space:
 * a token that was not signed here is refused before a query runs. The signature
 * uses the same secret the session cookies use, which every deployment already
 * has, and the token is short enough to print and to scan as a Code 128 barcode.
 */

const SECRET =
  process.env.ORDER_TOKEN_SECRET ??
  process.env.AUTH_SECRET ??
  process.env.NEXTAUTH_SECRET ??
  'development-order-token-secret';

const SIGNATURE_LENGTH = 20;

function signature(orderId: string): string {
  return createHmac('sha256', SECRET)
    .update(`order-status:${orderId}`)
    .digest('base64url')
    .slice(0, SIGNATURE_LENGTH);
}

/** The value printed in the receipt's barcode and used in its link. */
export function orderStatusToken(orderId: string): string {
  return `${orderId}.${signature(orderId)}`;
}

/** The order id a token names, or null when it was not signed here. */
export function orderIdFromStatusToken(token: string): string | null {
  const [orderId, given] = token.split('.');
  if (!orderId || !given) return null;
  const expected = signature(orderId);
  if (given.length !== expected.length) return null;
  // Constant-time enough for a public token: the signature is not a secret, the
  // order id behind it is what matters, and a mismatch simply means no page.
  let diff = 0;
  for (let index = 0; index < expected.length; index += 1) {
    diff |= (given.charCodeAt(index) ?? 0) ^ (expected.charCodeAt(index) ?? 0);
  }
  return diff === 0 ? orderId : null;
}
