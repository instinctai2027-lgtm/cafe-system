import type { Database } from '@/db';
import { modifierGroups, modifiers, productModifierGroups } from '@/db/schema';
import { SEED } from '@/db/seed-data';

/**
 * The coffee choice groups the tests order with. The demo seed deliberately ships
 * without them (a new cafe builds its own), so the fixture lives with the tests.
 */
export async function seedChoices(db: Database): Promise<void> {
  await db.insert(modifierGroups).values([
    { id: SEED.groups.sugar, tenantId: SEED.org, name: 'Sugar', nameAr: 'السكر', isRequired: false, minSelect: 0, maxSelect: 1, sortOrder: 1 },
    { id: SEED.groups.ice, tenantId: SEED.org, name: 'Ice', nameAr: 'الثلج', isRequired: false, minSelect: 0, maxSelect: 1, sortOrder: 2 },
    { id: SEED.groups.milk, tenantId: SEED.org, name: 'Milk', nameAr: 'اللبن', isRequired: false, minSelect: 0, maxSelect: 1, sortOrder: 3 },
    { id: SEED.groups.size, tenantId: SEED.org, name: 'Size', nameAr: 'الحجم', isRequired: true, minSelect: 1, maxSelect: 1, sortOrder: 4 },
    { id: SEED.groups.extras, tenantId: SEED.org, name: 'Extras', nameAr: 'إضافات', isRequired: false, minSelect: 0, maxSelect: 3, sortOrder: 5 },
  ]);

  await db.insert(modifiers).values([
    { id: SEED.modifiers.sugarNone, tenantId: SEED.org, groupId: SEED.groups.sugar, name: 'No sugar', nameAr: 'بدون سكر', priceDeltaMinor: 0, sortOrder: 1 },
    { id: SEED.modifiers.sugarLight, tenantId: SEED.org, groupId: SEED.groups.sugar, name: 'Light sugar', nameAr: 'سكر خفيف', priceDeltaMinor: 0, sortOrder: 2 },
    { id: SEED.modifiers.sugarNormal, tenantId: SEED.org, groupId: SEED.groups.sugar, name: 'Normal sugar', nameAr: 'سكر عادي', priceDeltaMinor: 0, sortOrder: 3, isDefault: true },
    { id: SEED.modifiers.sugarExtra, tenantId: SEED.org, groupId: SEED.groups.sugar, name: 'Extra sweet', nameAr: 'سكر زيادة', priceDeltaMinor: 0, sortOrder: 4 },
    { id: SEED.modifiers.iceNone, tenantId: SEED.org, groupId: SEED.groups.ice, name: 'No ice', nameAr: 'بدون ثلج', priceDeltaMinor: 0, sortOrder: 1 },
    { id: SEED.modifiers.iceLight, tenantId: SEED.org, groupId: SEED.groups.ice, name: 'Light ice', nameAr: 'ثلج قليل', priceDeltaMinor: 0, sortOrder: 2 },
    { id: SEED.modifiers.iceNormal, tenantId: SEED.org, groupId: SEED.groups.ice, name: 'Normal ice', nameAr: 'ثلج عادي', priceDeltaMinor: 0, sortOrder: 3, isDefault: true },
    { id: SEED.modifiers.milkFull, tenantId: SEED.org, groupId: SEED.groups.milk, name: 'Full-fat milk', nameAr: 'لبن كامل الدسم', priceDeltaMinor: 0, sortOrder: 1, isDefault: true },
    { id: SEED.modifiers.milkSkim, tenantId: SEED.org, groupId: SEED.groups.milk, name: 'Skimmed milk', nameAr: 'لبن خالي الدسم', priceDeltaMinor: 0, sortOrder: 2 },
    { id: SEED.modifiers.milkOat, tenantId: SEED.org, groupId: SEED.groups.milk, name: 'Oat milk', nameAr: 'لبن شوفان', priceDeltaMinor: 1000, sortOrder: 3 },
    { id: SEED.modifiers.extraShot, tenantId: SEED.org, groupId: SEED.groups.extras, name: 'Extra espresso shot', nameAr: 'شوت إسبريسو زيادة', priceDeltaMinor: 1500, sortOrder: 1 },
    { id: SEED.modifiers.vanillaSyrup, tenantId: SEED.org, groupId: SEED.groups.extras, name: 'Vanilla syrup', nameAr: 'سيرب فانيليا', priceDeltaMinor: 1000, sortOrder: 2 },
    { id: SEED.modifiers.caramelSyrup, tenantId: SEED.org, groupId: SEED.groups.extras, name: 'Caramel syrup', nameAr: 'سيرب كراميل', priceDeltaMinor: 1000, sortOrder: 3 },
    { id: SEED.modifiers.sizeSmall, tenantId: SEED.org, groupId: SEED.groups.size, name: 'Small', nameAr: 'صغير', priceDeltaMinor: 0, sortOrder: 1 },
    { id: SEED.modifiers.sizeMedium, tenantId: SEED.org, groupId: SEED.groups.size, name: 'Medium', nameAr: 'وسط', priceDeltaMinor: 700, sortOrder: 2, isDefault: true },
    { id: SEED.modifiers.sizeLarge, tenantId: SEED.org, groupId: SEED.groups.size, name: 'Large', nameAr: 'كبير', priceDeltaMinor: 1200, sortOrder: 3 },
  ]);

  await db.insert(productModifierGroups).values([
    { tenantId: SEED.org, productId: SEED.products.espresso, groupId: SEED.groups.sugar, sortOrder: 1 },
    { tenantId: SEED.org, productId: SEED.products.espresso, groupId: SEED.groups.extras, sortOrder: 2 },
    { tenantId: SEED.org, productId: SEED.products.flatWhite, groupId: SEED.groups.sugar, sortOrder: 1 },
    { tenantId: SEED.org, productId: SEED.products.flatWhite, groupId: SEED.groups.milk, sortOrder: 2 },
    { tenantId: SEED.org, productId: SEED.products.flatWhite, groupId: SEED.groups.size, sortOrder: 3 },
    { tenantId: SEED.org, productId: SEED.products.flatWhite, groupId: SEED.groups.extras, sortOrder: 4 },
    { tenantId: SEED.org, productId: SEED.products.turkish, groupId: SEED.groups.sugar, sortOrder: 1 },
    { tenantId: SEED.org, productId: SEED.products.icedLatte, groupId: SEED.groups.sugar, sortOrder: 1 },
    { tenantId: SEED.org, productId: SEED.products.icedLatte, groupId: SEED.groups.ice, sortOrder: 2 },
    { tenantId: SEED.org, productId: SEED.products.icedLatte, groupId: SEED.groups.milk, sortOrder: 3 },
    { tenantId: SEED.org, productId: SEED.products.icedLatte, groupId: SEED.groups.size, sortOrder: 4 },
    { tenantId: SEED.org, productId: SEED.products.orange, groupId: SEED.groups.ice, sortOrder: 1 },
    { tenantId: SEED.org, productId: SEED.products.orange, groupId: SEED.groups.size, sortOrder: 2 },
    // Sandwiches carry no drink extras: the Extras group is coffee (an extra shot,
    // syrups), and offering caramel syrup on a club sandwich is simply wrong.
  ]);
}
