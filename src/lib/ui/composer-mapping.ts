import type { ComposerCategory } from '@/components/order-composer';
import type { MenuCategoryView } from '@/server/services/menu';

/**
 * Maps the server menu view onto the composer's props.
 *
 * It exists so the four screens that render a menu (waiter, QR, kiosk, admin)
 * cannot drift in how they read a product's price, availability or modifier
 * groups.
 */
export function toComposerCategories(categories: readonly MenuCategoryView[]): ComposerCategory[] {
  return categories.map((category) => ({
    id: category.id,
    name: category.name,
    nameAr: category.nameAr,
    products: category.products.map((product) => ({
      id: product.id,
      name: product.name,
      nameAr: product.nameAr,
      priceMinor: product.priceMinor,
      isAvailable: product.isAvailable,
      is86: product.is86,
      station: product.station,
      imageUrl: product.imageUrl,
      modifierGroups: product.modifierGroups.map((group) => ({
        id: group.id,
        name: group.name,
        isRequired: group.isRequired,
        minSelect: group.minSelect,
        maxSelect: group.maxSelect,
        modifiers: group.modifiers.map((modifier) => ({
          id: modifier.id,
          name: modifier.name,
          priceDeltaMinor: modifier.priceDeltaMinor,
          isDefault: modifier.isDefault,
        })),
      })),
    })),
  }));
}
