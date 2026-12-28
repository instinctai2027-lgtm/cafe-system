import { afterEach, describe, expect, it } from 'vitest';

import { customerBaseUrl, isLoopbackHost, lanAddress } from '@/lib/public-url';

/**
 * Where a printed code points.
 *
 * A code printed from the machine's own browser used to carry `localhost`, which
 * a phone reads as itself. These checks pin the rule: a configured address wins,
 * a real host is used as it is, and a loopback host becomes this machine's
 * address on the cafe network.
 */

const saved = { ...process.env };

afterEach(() => {
  process.env = { ...saved };
});

const interfaces = (address: string | null) => ({
  lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true } as never],
  eth0: address ? [{ address, family: 'IPv4', internal: false } as never] : [],
});

describe('customerBaseUrl', () => {
  it('uses the configured customer site and drops a trailing slash', () => {
    process.env.CUSTOMER_SITE_URL = 'https://cafe.example.com/';
    expect(customerBaseUrl('localhost:3000', 'http')).toBe('https://cafe.example.com');
  });

  it('keeps the host the page was opened on when it is reachable', () => {
    delete process.env.CUSTOMER_SITE_URL;
    expect(customerBaseUrl('192.168.1.20:3000', 'http')).toBe('http://192.168.1.20:3000');
    expect(customerBaseUrl('cafe.example.com', 'https')).toBe('https://cafe.example.com');
  });

  it('replaces localhost with this machine address on the cafe network', () => {
    delete process.env.CUSTOMER_SITE_URL;
    process.env.PORT = '3000';
    delete process.env.CUSTOMERS_PORT;
    expect(customerBaseUrl('localhost:3000', 'http')).toBe(`http://${lanAddress()}:3000`);
    expect(customerBaseUrl('127.0.0.1:3000', 'http')).not.toContain('127.0.0.1');
  });

  it('uses the customer port when the customer process is the one serving', () => {
    delete process.env.CUSTOMER_SITE_URL;
    process.env.PORT = '3000';
    process.env.CUSTOMERS_PORT = '3001';
    expect(customerBaseUrl('localhost:3000', 'http')).toBe(`http://${lanAddress()}:3001`);
  });
});

describe('isLoopbackHost', () => {
  it('recognises the addresses only this machine can open', () => {
    for (const host of ['localhost', 'localhost:3000', '127.0.0.1:3000', '[::1]:3000', '0.0.0.0:3000']) {
      expect(isLoopbackHost(host), host).toBe(true);
    }
    for (const host of ['192.168.1.20:3000', 'cafe.example.com', '10.0.0.5']) {
      expect(isLoopbackHost(host), host).toBe(false);
    }
  });
});

describe('lanAddress', () => {
  it('takes the first address that is not the loopback adapter', () => {
    expect(lanAddress(interfaces('192.168.1.20'))).toBe('192.168.1.20');
  });

  it('returns null when the machine is alone', () => {
    expect(lanAddress(interfaces(null))).toBeNull();
  });
});
