import { describe, expect, it } from 'vitest';
import { formatQuantity } from '@/lib/ui/format';

describe('quantity formatting', () => {
  it('prints litres above a thousand millilitres', () => {
    expect(formatQuantity(1_650_000, 'MILLILITRE')).toBe('1.65 L');
    expect(formatQuantity(1_200_000, 'MILLILITRE')).toBe('1.2 L');
    expect(formatQuantity(250_000, 'MILLILITRE')).toBe('250 ml');
  });

  it('prints kilos above a thousand grams', () => {
    expect(formatQuantity(720_000, 'GRAM')).toBe('720 g');
    expect(formatQuantity(1_200_000, 'GRAM')).toBe('1.2 kg');
    expect(formatQuantity(18_000, 'GRAM')).toBe('18 g');
  });

  it('keeps pieces as pieces and handles zero', () => {
    expect(formatQuantity(22_000, 'PIECE')).toBe('22 pcs');
    expect(formatQuantity(0, 'GRAM')).toBe('0 g');
  });

  it('uses the labels it is given', () => {
    expect(formatQuantity(1_650_000, 'MILLILITRE', { gram: 'جم', kilogram: 'كجم', millilitre: 'مل', litre: 'لتر', piece: 'قطعة' })).toBe('1.65 لتر');
  });
});
