import { describe, expect, it } from 'vitest';
import { formatEgyptianPhone, normalizeEgyptianPhone } from '@/server/services/customers';

/**
 * One canonical phone number per customer.
 *
 * The whole customer record hangs off this: duplicates are prevented by a unique
 * index on the normalized form, so if two spellings of the same number normalize
 * differently the shop ends up with two accounts for one person, and if two
 * different numbers collide it refuses a real customer.
 */

describe('Egyptian phone normalization', () => {
  it('accepts every way people write the same mobile number', () => {
    for (const written of [
      '01012345678',
      '0101 234 5678',
      '0101-234-5678',
      '+201012345678',
      '+20 101 234 5678',
      '00201012345678',
      '201012345678',
      '1012345678',
      '(010) 1234 5678',
    ]) {
      expect(normalizeEgyptianPhone(written), written).toBe('+201012345678');
    }
  });

  it('accepts the four mobile prefixes and nothing else', () => {
    expect(normalizeEgyptianPhone('01112345678')).toBe('+201112345678');
    expect(normalizeEgyptianPhone('01212345678')).toBe('+201212345678');
    expect(normalizeEgyptianPhone('01512345678')).toBe('+201512345678');
    // 013 and 014 are not mobile ranges.
    expect(normalizeEgyptianPhone('01312345678')).toBeNull();
    expect(normalizeEgyptianPhone('01412345678')).toBeNull();
  });

  it('refuses what is not a mobile number instead of guessing', () => {
    expect(normalizeEgyptianPhone('')).toBeNull();
    expect(normalizeEgyptianPhone('0101234')).toBeNull();
    expect(normalizeEgyptianPhone('010123456789')).toBeNull();
    expect(normalizeEgyptianPhone('0223456789')).toBeNull();
    expect(normalizeEgyptianPhone('hello')).toBeNull();
  });

  it('shows the number the way a person reads it', () => {
    expect(formatEgyptianPhone('+201012345678')).toBe('0101 234 5678');
    expect(formatEgyptianPhone('nonsense')).toBe('nonsense');
  });
});
