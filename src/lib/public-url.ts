/**
 * Where the customer-facing links point.
 *
 * The receipt and the table codes are printed from the staff system, but the
 * person who scans them lands on the customer site, which lives on its own
 * deployment. One setting names that site, so a code printed today still opens
 * the right place after the deployment changes.
 */
export const DEFAULT_CUSTOMER_SITE = 'https://zayed-coffee.vercel.app';

export function customerBaseUrl(fallbackHost?: string | null, proto = 'https'): string {
  const configured = process.env.CUSTOMER_SITE_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (fallbackHost) return `${proto}://${fallbackHost}`;
  return DEFAULT_CUSTOMER_SITE;
}
