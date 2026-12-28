import { networkInterfaces } from 'node:os';

/**
 * Where the customer-facing links point.
 *
 * The receipt and the table codes are printed from the staff system, but the
 * person who scans them lands on the customer site, which may live on its own
 * deployment. One setting names that site, so a code printed today still opens
 * the right place after the deployment changes.
 *
 * With nothing configured the request's own host is used - except when that host
 * is this machine (`localhost`), which no phone can open. A code printed from a
 * laptop's own browser then carries the machine's address on the cafe network
 * instead, so scanning it from a phone at the counter works without any setup.
 */
export const DEFAULT_CUSTOMER_SITE = 'https://zayed-coffee.vercel.app';

const LOOPBACK = /^(localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1\]|::1)(?::\d+)?$/i;

/** True for a host that only resolves on the machine that printed the code. */
export function isLoopbackHost(host: string): boolean {
  return LOOPBACK.test(host.trim());
}

/**
 * This machine's address on the local network, or null when it has none.
 *
 * The first non-internal IPv4 address is the one a phone on the cafe's Wi-Fi can
 * reach; a machine with no network (or only a loopback adapter) returns null.
 */
export function lanAddress(
  interfaces: ReturnType<typeof networkInterfaces> = networkInterfaces(),
): string | null {
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) return entry.address;
    }
  }
  return null;
}

export function customerBaseUrl(fallbackHost?: string | null, proto = 'https'): string {
  const configured = process.env.CUSTOMER_SITE_URL?.trim().replace(/\/+$/, '');
  if (configured) return configured;

  const host = fallbackHost?.trim() ?? '';
  if (host && !isLoopbackHost(host)) return `${proto}://${host}`;

  const lan = lanAddress();
  if (lan) {
    const port = (process.env.CUSTOMERS_PORT ?? process.env.PORT ?? '3000').trim();
    return `http://${lan}${port ? `:${port}` : ''}`;
  }

  // No network address to hand out: keep the host the page was opened on.
  if (host) return `${proto}://${host}`;
  return DEFAULT_CUSTOMER_SITE;
}
