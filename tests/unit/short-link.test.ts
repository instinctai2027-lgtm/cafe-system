import { describe, expect, it } from 'vitest';

import { branchSlug, parseTableSlug, slugify, tablePath, tableSlug } from '@/lib/short-link';

describe('short links', () => {
  it('folds a name into a plain slug', () => {
    expect(slugify('Sheikh Zayed')).toBe('sheikh-zayed');
    expect(slugify('  Maadi  ')).toBe('maadi');
    expect(slugify('Café  Café')).toBe('cafe-cafe');
    expect(slugify('A--B')).toBe('a-b');
  });

  it('builds the table address from the branch code', () => {
    expect(tablePath({ code: 'MAADI', name: 'Maadi' }, '3')).toBe('/t/maadi-3');
    expect(tablePath({ code: 'sheikh_zayed', name: 'Sheikh Zayed' }, 'A 4')).toBe('/t/sheikh-zayed-a-4');
  });

  it('falls back to the name, then the id, when the code folds to nothing', () => {
    expect(branchSlug({ code: 'كافيه', name: 'Costa' })).toBe('costa');
    expect(branchSlug({ code: '', name: '', id: 'AB12CD34-0000' })).toBe('ab12cd');
    expect(branchSlug({})).toBe('branch');
  });

  it('reads the branch and the table back out of an address', () => {
    expect(parseTableSlug('maadi-3')).toEqual({ branch: 'maadi', table: '3' });
    // A branch slug that carries its own dashes keeps them; the table is last.
    expect(parseTableSlug('sheikh-zayed-a-4')).toEqual({ branch: 'sheikh-zayed-a', table: '4' });
  });

  it('refuses an address with no table part', () => {
    expect(parseTableSlug('maadi')).toBeNull();
    expect(parseTableSlug('maadi-')).toBeNull();
    expect(parseTableSlug('-3')).toBeNull();
    expect(parseTableSlug('')).toBeNull();
  });

  it('keeps a table number readable', () => {
    expect(tableSlug('12')).toBe('12');
    expect(tableSlug('A-3')).toBe('a-3');
    expect(tableSlug('')).toBe('table');
  });
});
