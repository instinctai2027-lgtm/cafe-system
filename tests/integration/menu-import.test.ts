import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { products } from '@/db/schema';
import { SEED } from '@/db/seed-data';
import { importMenu, parsePrice, previewMenuImport } from '@/server/services/menu-import';
import { actorFor, closeDb, db, seed } from '../helpers/db';

/**
 * Importing a menu from a spreadsheet.
 *
 * The owner's prices are already written down somewhere. The import reads them,
 * shows exactly what it will create, refuses a file with a bad row instead of
 * half-importing it, and never turns the same file into two menus.
 */

// Names and SKUs the demo menu does not already have, so the assertions are about
// what this file created and not about the seeded menu.
const CSV = `name,name_ar,category,price,station,sku
Imported Flat White,فلات وايت مستورد,Imported Drinks,45,BAR,IMP-FW-1
Imported Cappuccino,كابتشينو مستورد,Imported Drinks,42.5,BAR,IMP-CAP-1
Imported Cheesecake,تشيز كيك مستورد,Imported Desserts,60,KITCHEN,IMP-CH-1
`;

beforeEach(async () => {
  await seed();
});

afterAll(async () => {
  await closeDb();
});

describe('reading the file', () => {
  it('turns pounds and piastres into whole piastres', () => {
    expect(parsePrice('45')).toBe(4_500);
    expect(parsePrice('42.5')).toBe(4_250);
    expect(parsePrice('1,234.50')).toBe(123_450);
    expect(parsePrice('abc')).toBeNull();
    expect(parsePrice('45.678')).toBeNull();
  });

  it('previews what would be created and writes nothing', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const before = (await db().select().from(products).where(eq(products.tenantId, SEED.org))).length;

    const shown = await previewMenuImport(db(), { actor: manager, csv: CSV });
    expect(shown.rows).toHaveLength(3);
    expect(shown.problems).toHaveLength(0);
    expect(shown.duplicates).toHaveLength(0);
    expect(shown.newCategories).toContain('Imported Drinks');

    const after = (await db().select().from(products).where(eq(products.tenantId, SEED.org))).length;
    expect(after).toBe(before);
  });

  it('reports a bad row with its line number', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const shown = await previewMenuImport(db(), {
      actor: manager,
      csv: 'name,category,price\nImported Good,Imported Drinks,20\nImported Bad,Imported Drinks,free\n',
    });
    expect(shown.rows).toHaveLength(1);
    expect(shown.problems).toHaveLength(1);
    expect(shown.problems[0]?.line).toBe(3);
  });
});

describe('importing', () => {
  it('creates the sections and the items at the prices in the file', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const result = await importMenu(db(), { actor: manager, csv: CSV });
    expect(result.created).toBe(3);

    const rows = await db().select().from(products).where(eq(products.tenantId, SEED.org));
    const flatWhite = rows.find((row) => row.sku === 'IMP-FW-1');
    expect(flatWhite?.basePriceMinor).toBe(4_500);
    expect(flatWhite?.nameAr).toBe('فلات وايت مستورد');
    expect(flatWhite?.station).toBe('BAR');
  });

  it('refuses the whole file when a row cannot be read', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const before = (await db().select().from(products).where(eq(products.tenantId, SEED.org))).length;

    let code = '';
    try {
      await importMenu(db(), {
        actor: manager,
        csv: 'name,category,price\nImported Ok,Imported Drinks,20\nImported Bad,Imported Drinks,oops\n',
      });
    } catch (error) {
      code = (error as { code?: string }).code ?? '';
    }
    expect(code).toBe('VALIDATION_ERROR');

    const after = (await db().select().from(products).where(eq(products.tenantId, SEED.org))).length;
    expect(after).toBe(before);
  });

  it('does not import the same file twice', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await importMenu(db(), { actor: manager, csv: CSV });
    const second = await importMenu(db(), { actor: manager, csv: CSV });
    expect(second.created).toBe(0);
    expect(second.skipped).toBe(3);

    const rows = await db().select().from(products).where(eq(products.tenantId, SEED.org));
    expect(rows.filter((row) => row.sku === 'IMP-FW-1')).toHaveLength(1);
  });
});
