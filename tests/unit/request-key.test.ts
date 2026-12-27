import { describe, expect, it, vi } from 'vitest';
import { createRequestKeys, randomId } from '@/lib/request-key';

describe('request keys', () => {
  it('repeats the key until the operation is done', () => {
    const keys = createRequestKeys();
    const first = keys.keyFor('pay:1:100');
    expect(keys.keyFor('pay:1:100')).toBe(first);
    keys.done('pay:1:100');
    expect(keys.keyFor('pay:1:100')).not.toBe(first);
  });

  it('works where randomUUID is missing (plain HTTP on the LAN)', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: real.getRandomValues.bind(real) });
    expect(randomId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    vi.unstubAllGlobals();
  });
});
