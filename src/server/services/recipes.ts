import { and, eq, inArray } from 'drizzle-orm';
import type { Db } from '@/db';
import { recipes } from '@/db/schema';
import { addRequirement, type StockRequirements } from './inventory';

/**
 * Recipe expansion: turning ordered products and their selected modifiers into
 * the exact amount of each ingredient the branch has to give up.
 *
 * A modifier recipe is additive - "extra shot" consumes more coffee, "oat milk"
 * consumes oat milk. Modelling a swap as "base minus something" would need
 * negative recipe quantities and a much more fragile model; the seed therefore
 * prices milk options as extras rather than swaps.
 */

export interface RecipeLine {
  readonly productId: string;
  readonly inventoryItemId: string;
  readonly modifierId: string | null;
  readonly quantityMilli: number;
}

export async function loadRecipes(
  db: Db,
  tenantId: string,
  productIds: readonly string[],
): Promise<RecipeLine[]> {
  if (productIds.length === 0) return [];
  const rows = await db
    .select({
      productId: recipes.productId,
      inventoryItemId: recipes.inventoryItemId,
      modifierId: recipes.modifierId,
      quantityMilli: recipes.quantityMilli,
    })
    .from(recipes)
    .where(and(eq(recipes.tenantId, tenantId), inArray(recipes.productId, [...productIds])));
  return rows;
}

export interface RequirementLine {
  readonly productId: string;
  readonly quantity: number;
  readonly modifiers: readonly { readonly modifierId: string }[];
}

export function requirementsFor(
  lines: readonly RequirementLine[],
  recipeLines: readonly RecipeLine[],
): StockRequirements {
  const baseByProduct = new Map<string, RecipeLine[]>();
  const byModifier = new Map<string, RecipeLine[]>();

  for (const recipe of recipeLines) {
    if (recipe.modifierId) {
      const list = byModifier.get(recipe.modifierId) ?? [];
      list.push(recipe);
      byModifier.set(recipe.modifierId, list);
    } else {
      const list = baseByProduct.get(recipe.productId) ?? [];
      list.push(recipe);
      baseByProduct.set(recipe.productId, list);
    }
  }

  const requirements: StockRequirements = new Map();
  for (const line of lines) {
    for (const recipe of baseByProduct.get(line.productId) ?? []) {
      addRequirement(requirements, recipe.inventoryItemId, recipe.quantityMilli * line.quantity);
    }
    for (const modifier of line.modifiers) {
      for (const recipe of byModifier.get(modifier.modifierId) ?? []) {
        addRequirement(requirements, recipe.inventoryItemId, recipe.quantityMilli * line.quantity);
      }
    }
  }
  return requirements;
}
