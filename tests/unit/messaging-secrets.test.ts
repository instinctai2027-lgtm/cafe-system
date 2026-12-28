import { afterEach, describe, expect, it } from 'vitest';

import { isSealed, openSecret, sealSecret } from '@/server/messaging/secrets';

/**
 * The Evolution key at rest.
 *
 * The key is a bearer credential for the WhatsApp bridge: a database dump alone
 * must not be enough to send as the cafe. The secret that protects it lives in
 * the environment, and the app has to keep working before it is set.
 */
const saved = process.env.MESSAGING_KEY_SECRET;

afterEach(() => {
  if (saved === undefined) delete process.env.MESSAGING_KEY_SECRET;
  else process.env.MESSAGING_KEY_SECRET = saved;
});

describe('sealing the messaging key', () => {
  it('round-trips a key without leaving it readable', () => {
    process.env.MESSAGING_KEY_SECRET = 'a'.repeat(48);
    const sealed = sealSecret('evolution-secret-key');
    expect(sealed).not.toContain('evolution-secret-key');
    expect(isSealed(sealed)).toBe(true);
    expect(openSecret(sealed)).toBe('evolution-secret-key');
  });

  it('seals the same key differently every time', () => {
    process.env.MESSAGING_KEY_SECRET = 'b'.repeat(48);
    expect(sealSecret('same')).not.toBe(sealSecret('same'));
  });

  it('keeps working before the secret is set, and says it is unprotected', () => {
    delete process.env.MESSAGING_KEY_SECRET;
    const stored = sealSecret('typed-as-is');
    expect(stored).toBe('typed-as-is');
    expect(isSealed(stored)).toBe(false);
    expect(openSecret(stored)).toBe('typed-as-is');
  });

  it('refuses a key that the current secret cannot open', () => {
    process.env.MESSAGING_KEY_SECRET = 'c'.repeat(48);
    const sealed = sealSecret('key-under-c');
    process.env.MESSAGING_KEY_SECRET = 'd'.repeat(48);
    expect(openSecret(sealed)).toBeNull();
    delete process.env.MESSAGING_KEY_SECRET;
    expect(openSecret(sealed)).toBeNull();
  });

  it('reads a key stored before encryption existed', () => {
    process.env.MESSAGING_KEY_SECRET = 'e'.repeat(48);
    expect(openSecret('legacy-plain-key')).toBe('legacy-plain-key');
    expect(isSealed('legacy-plain-key')).toBe(false);
  });
});
