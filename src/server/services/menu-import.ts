import { eq } from 'drizzle-orm';
import type { Database, Db } from '@/db';
import { categories, products } from '@/db/schema';
import { assertCan, resolveTenantScope } from '@/server/auth/actor';
import type { SessionActor } from '@/server/auth/session';
import { errors } from '@/server/errors';
import { createCategory, createProduct } from './menu-create';

/**
 * Bringing a menu in from a spreadsheet.
 *
 * The owner already has the prices somewhere: a spreadsheet, a printed list, the
 * old till. Retyping them into the menu screen is where a 45 becomes a 54, so the
 * supported format is a small CSV that can be read back, checked, previewed and
 * only then written.
 *
 * Two rules shape this file:
 *   - Nothing is written until the owner has seen the preview. The preview reports
 *     every row it cannot read, with the line number, instead of quietly skipping
 *     it.
 *   - A row that looks like something already on the menu is reported as a
 *     duplicate rather than created twice: an import run twice must not double the
 *     menu.
 *
 * Prices are read as decimal pounds and converted to whole piastres here, with
 * integer arithmetic only - a price is money and money is never a float.
 */

export interface MenuImportRow {
  readonly line: number;
  readonly name: string;
  readonly nameAr: string | null;
  readonly category: string;
  readonly priceMinor: number;
  readonly station: 'KITCHEN' | 'BAR' | 'NONE';
  readonly sku: string | null;
}

export interface MenuImportProblem {
  readonly line: number;
  readonly message: string;
}

export interface MenuImportPreview {
  /** Rows that would be created, in file order. */
  readonly rows: readonly MenuImportRow[];
  /** Rows that cannot be read, with the line they are on. */
  readonly problems: readonly MenuImportProblem[];
  /** Rows that match something already on the menu. */
  readonly duplicates: readonly MenuImportProblem[];
  /** Sections the file needs that do not exist yet. */
  readonly newCategories: readonly string[];
}

const HEADER = ['name', 'category', 'price'] as const;
/**
 * The stations a row may name. Bakery items are prepared on the kitchen station
 * in this build, so BAKERY is reported as an unknown station rather than silently
 * turned into something else.
 */
const STATIONS = ['KITCHEN', 'BAR', 'NONE'] as const;

/** A price as people write it: 45, 45.5, 45.50, 1,234.50. */
function parsePriceMinor(raw: string): number | null {
  const cleaned = raw.replace(/[\s,٬]/g, '').replace(/[٠-٩]/g, (digit) =>
    String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)),
  );
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(cleaned);
  if (!match) return null;
  const pounds = Number(match[1]);
  const piastres = Number((match[2] ?? '').padEnd(2, '0'));
  if (!Number.isSafeInteger(pounds) || pounds > 1_000_000) return null;
  return pounds * 100 + piastres;
}

function splitCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ',' && !quoted) {
      cells.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}

export function parseMenuCsv(text: string): {
  rows: MenuImportRow[];
  problems: MenuImportProblem[];
} {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const rows: MenuImportRow[] = [];
  const problems: MenuImportProblem[] = [];

  const headerIndex = lines.findIndex((line) => line.trim().length > 0);
  if (headerIndex === -1) {
    return { rows, problems: [{ line: 1, message: 'The file is empty.' }] };
  }
  const header = splitCsvLine(lines[headerIndex]!).map((cell) => cell.toLowerCase());
  const columnOf = (name: string) => header.indexOf(name);
  for (const required of HEADER) {
    if (columnOf(required) === -1) {
      return {
        rows,
        problems: [{ line: headerIndex + 1, message: `The header needs a "${required}" column.` }],
      };
    }
  }

  for (let index = headerIndex + 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim().length === 0) continue;
    const lineNumber = index + 1;
    const cells = splitCsvLine(line);
    const name = (cells[columnOf('name')] ?? '').trim();
    const category = (cells[columnOf('category')] ?? '').trim();
    const priceRaw = (cells[columnOf('price')] ?? '').trim();
    const nameAr = columnOf('name_ar') === -1 ? '' : (cells[columnOf('name_ar')] ?? '').trim();
    const stationRaw = (columnOf('station') === -1 ? '' : (cells[columnOf('station')] ?? '').trim()).toUpperCase();
    const sku = columnOf('sku') === -1 ? '' : (cells[columnOf('sku')] ?? '').trim();

    if (name.length < 2) {
      problems.push({ line: lineNumber, message: 'The item needs a name.' });
      continue;
    }
    if (category.length < 2) {
      problems.push({ line: lineNumber, message: 'The item needs a section.' });
      continue;
    }
    const priceMinor = parsePriceMinor(priceRaw);
    if (priceMinor === null) {
      problems.push({ line: lineNumber, message: `"${priceRaw}" is not a price.` });
      continue;
    }
    if (stationRaw && !(STATIONS as readonly string[]).includes(stationRaw)) {
      problems.push({ line: lineNumber, message: `"${stationRaw}" is not a station.` });
      continue;
    }

    rows.push({
      line: lineNumber,
      name,
      nameAr: nameAr || null,
      category,
      priceMinor,
      station: (stationRaw || 'NONE') as MenuImportRow['station'],
      sku: sku || null,
    });
  }

  return { rows, problems };
}

async function preview(
  db: Db,
  params: { actor: SessionActor; csv: string },
): Promise<MenuImportPreview> {
  assertCan(params.actor, 'menu:manage');
  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const parsed = parseMenuCsv(params.csv);

  const existingCategories = await db
    .select({ id: categories.id, name: categories.name, nameAr: categories.nameAr })
    .from(categories)
    .where(eq(categories.tenantId, tenantId));
  const existingProducts = await db
    .select({ name: products.name, sku: products.sku, categoryId: products.categoryId })
    .from(products)
    .where(eq(products.tenantId, tenantId));

  const categoryByName = new Map<string, string>();
  for (const category of existingCategories) {
    categoryByName.set(category.name.trim().toLowerCase(), category.id);
    if (category.nameAr) categoryByName.set(category.nameAr.trim().toLowerCase(), category.id);
  }

  const duplicates: MenuImportProblem[] = [];
  const newCategories = new Set<string>();
  const seenNames = new Set<string>();
  const seenSkus = new Set<string>();
  const rows: MenuImportRow[] = [];

  for (const row of parsed.rows) {
    const categoryKey = row.category.toLowerCase();
    const categoryId = categoryByName.get(categoryKey);
    const skuKey = row.sku?.toLowerCase() ?? null;
    const nameKey = `${categoryKey}:${row.name.toLowerCase()}`;

    if (seenNames.has(nameKey)) {
      duplicates.push({ line: row.line, message: 'The same item appears twice in this file.' });
      continue;
    }
    if (skuKey && seenSkus.has(skuKey)) {
      duplicates.push({ line: row.line, message: 'The same SKU appears twice in this file.' });
      continue;
    }
    const alreadyThere =
      existingProducts.some(
        (product) =>
          product.categoryId === categoryId && product.name.trim().toLowerCase() === row.name.toLowerCase(),
      ) || (skuKey !== null && existingProducts.some((product) => product.sku.toLowerCase() === skuKey));
    if (alreadyThere) {
      duplicates.push({ line: row.line, message: 'This item is already on the menu.' });
      continue;
    }

    seenNames.add(nameKey);
    if (skuKey) seenSkus.add(skuKey);
    if (!categoryId) newCategories.add(row.category);
    rows.push(row);
  }

  return {
    rows,
    problems: parsed.problems,
    duplicates,
    newCategories: [...newCategories],
  };
}

/** Reads the file and says what would happen, without writing anything. */
export async function previewMenuImport(
  db: Db,
  params: { actor: SessionActor; csv: string },
): Promise<MenuImportPreview> {
  return preview(db, params);
}

/**
 * Writes the rows the preview showed.
 *
 * Refuses while any row could not be read: an import that half-succeeds leaves the
 * owner with a menu they cannot trust and no list of what went wrong. Rows already
 * on the menu are skipped rather than duplicated, so running the same file twice is
 * safe.
 */
export async function importMenu(
  db: Database,
  params: { actor: SessionActor; csv: string },
): Promise<{ created: number; skipped: number; problems: readonly MenuImportProblem[] }> {
  const shown = await preview(db, params);
  if (shown.problems.length > 0) {
    throw errors.validation('Fix the rows listed before importing.', [
      ...shown.problems.map((problem) => ({
        field: `line ${problem.line}`,
        message: problem.message,
      })),
    ]);
  }

  const tenantId = resolveTenantScope(params.actor, params.actor.tenantId);
  const categoryIds = new Map<string, string>();
  const existing = await db
    .select({ id: categories.id, name: categories.name, nameAr: categories.nameAr })
    .from(categories)
    .where(eq(categories.tenantId, tenantId));
  for (const category of existing) {
    categoryIds.set(category.name.trim().toLowerCase(), category.id);
    if (category.nameAr) categoryIds.set(category.nameAr.trim().toLowerCase(), category.id);
  }

  let created = 0;
  for (const row of shown.rows) {
    const key = row.category.toLowerCase();
    let categoryId = categoryIds.get(key);
    if (!categoryId) {
      const result = await createCategory(db, {
        actor: params.actor,
        input: { name: row.category },
      });
      categoryId = result.categoryId;
      categoryIds.set(key, categoryId);
    }
    await createProduct(db, {
      actor: params.actor,
      input: {
        categoryId,
        name: row.name,
        nameAr: row.nameAr ?? undefined,
        basePriceMinor: row.priceMinor,
        station: row.station,
        sku: row.sku ?? undefined,
      },
    });
    created += 1;
  }

  return { created, skipped: shown.duplicates.length, problems: shown.problems };
}

/** Exported for the tests that pin the arithmetic down. */
export const parsePrice = parsePriceMinor;
