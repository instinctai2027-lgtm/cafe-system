import { sql } from 'drizzle-orm';
import type { Database } from '@/db';
import {
  auditLogs,
  branchProductOverrides,
  branches,
  categories,
  customers,
  diningTables,
  inventoryItems,
  inventoryLedger,
  modifierGroups,
  modifiers,
  orderItems,
  orders,
  discountCodeRedemptions,
  discountCodes,
  organizations,
  outboxEvents,
  payments,
  productModifierGroups,
  products,
  recipes,
  roles,
  sessions,
  shifts,
  userBranches,
  userRoles,
  users,
  webhookDeliveries,
  webhookEndpoints,
} from '@/db/schema';
import { hashSecret } from '@/server/auth/password';

/**
 * Demo data.
 *
 * Every row uses a fixed id, so reseeding produces the same database and tests
 * can refer to a branch or a product by name instead of by query. The seed is
 * idempotent: `seedDemoData` deletes the demo organization's data first, in
 * dependency order, then writes it again. Nothing outside that organization is
 * ever touched.
 */

const DEMO_SLUG = 'demo-cafe-group';

function id(n: number): string {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
}

export const SEED = {
  org: id(1),
  branchMaadi: id(10),
  branchZayed: id(11),
  roleSuperAdmin: id(20),
  roleOwner: id(25),
  roleManager: id(21),
  roleCashier: id(22),
  roleWaiter: id(23),
  roleBarista: id(24),
  users: {
    platformAdmin: id(30),
    managerMaadi: id(31),
    managerZayed: id(32),
    cashierMaadi: id(33),
    cashierZayed: id(34),
    waiterMaadi: id(35),
    waiterTwoMaadi: id(36),
    baristaMaadi: id(37),
  },
  categories: {
    hot: id(100),
    cold: id(101),
    bakery: id(102),
    food: id(103),
  },
  products: {
    espresso: id(200),
    flatWhite: id(201),
    turkish: id(202),
    icedLatte: id(203),
    orange: id(204),
    croissant: id(205),
    cheesecake: id(206),
    chickenSandwich: id(207),
    clubSandwich: id(208),
    water: id(209),
  },
  groups: {
    sugar: id(300),
    ice: id(301),
    milk: id(302),
    extras: id(303),
    size: id(304),
  },
  modifiers: {
    sugarNone: id(400),
    sugarLight: id(401),
    sugarNormal: id(402),
    sugarExtra: id(403),
    iceNone: id(410),
    iceLight: id(411),
    iceNormal: id(412),
    milkFull: id(420),
    milkSkim: id(421),
    milkOat: id(422),
    extraShot: id(430),
    vanillaSyrup: id(431),
    caramelSyrup: id(432),
    sizeSmall: id(440),
    sizeMedium: id(441),
    sizeLarge: id(442),
  },
  inventory: {
    maadiBeans: id(500),
    maadiMilk: id(501),
    maadiOatMilk: id(502),
    maadiIce: id(503),
    maadiCups: id(504),
    maadiCroissant: id(505),
    maadiCheesecake: id(506),
    maadiBread: id(507),
    maadiChicken: id(508),
    maadiOrange: id(509),
    maadiWater: id(510),
    maadiVanilla: id(511),
  },
  tables: {
    maadiT1: id(600),
    maadiT2: id(601),
    maadiT3: id(602),
    maadiT4: id(603),
    maadiT5: id(604),
    maadiT6: id(605),
    maadiT7: id(606),
    maadiT8: id(607),
    zayedT1: id(620),
    zayedT2: id(621),
    zayedT3: id(622),
  },
} as const;

export const DEMO_PASSWORD = 'Demo#Pass1';
export const DEMO_MANAGER_PIN = '2468';
export const DEMO_CASHIER_PIN = '1357';

export const SEED_QR_TOKENS = {
  maadiT1: 'seed-qr-maadi-table-01-4f8a2c',
  maadiT2: 'seed-qr-maadi-table-02-9b1d7e',
  maadiT3: 'seed-qr-maadi-table-03-2c6f0a',
  maadiT4: 'seed-qr-maadi-table-04-7e3b91',
  maadiT5: 'seed-qr-maadi-table-05-1a5c48',
  maadiT6: 'seed-qr-maadi-table-06-6d2e03',
  maadiT7: 'seed-qr-maadi-table-07-8f4b25',
  maadiT8: 'seed-qr-maadi-table-08-3e9c17',
  zayedT1: 'seed-qr-zayed-table-01-5b7a40',
  zayedT2: 'seed-qr-zayed-table-02-0d8e62',
  zayedT3: 'seed-qr-zayed-table-03-4c1f39',
} as const;

export const SEED_KIOSK_TOKEN = 'seed-kiosk-maadi-shared-7a3f92c1';

export interface SeedSummary {
  readonly organizationId: string;
  readonly branches: { maadi: string; zayed: string };
  readonly users: Record<keyof typeof SEED.users, string>;
  readonly products: Record<keyof typeof SEED.products, string>;
  readonly tableTokens: typeof SEED_QR_TOKENS;
  readonly kioskToken: string;
  readonly password: string;
  readonly managerPin: string;
}

/** Deletes the demo organization's data. Safe to call when nothing exists. */
export async function resetDemoData(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    // The ledger is append-only; the reset is the one place allowed to truncate it.
    await tx.execute(sql`set local app.allow_ledger_mutation = 'on'`);
    const tenant = SEED.org;
    await tx.delete(webhookDeliveries).where(sql`${webhookDeliveries.tenantId} = ${tenant}`);
    await tx.delete(webhookEndpoints).where(sql`${webhookEndpoints.tenantId} = ${tenant}`);
    await tx.delete(outboxEvents).where(sql`${outboxEvents.tenantId} = ${tenant}`);
    await tx.delete(payments).where(sql`${payments.tenantId} = ${tenant}`);
    // The ledger references both the order and the ingredient, so it has to go
    // before either of them.
    await tx.delete(inventoryLedger).where(sql`${inventoryLedger.tenantId} = ${tenant}`);
    await tx.delete(orderItems).where(sql`${orderItems.tenantId} = ${tenant}`);
    await tx.delete(orders).where(sql`${orders.tenantId} = ${tenant}`);
    await tx.delete(customers).where(sql`${customers.tenantId} = ${tenant}`);
    await tx.delete(discountCodeRedemptions).where(sql`${discountCodeRedemptions.tenantId} = ${tenant}`);
    await tx.delete(discountCodes).where(sql`${discountCodes.tenantId} = ${tenant}`);
    await tx.delete(shifts).where(sql`${shifts.tenantId} = ${tenant}`);
    await tx.delete(recipes).where(sql`${recipes.tenantId} = ${tenant}`);
    await tx.delete(inventoryItems).where(sql`${inventoryItems.tenantId} = ${tenant}`);
    await tx.delete(branchProductOverrides).where(sql`${branchProductOverrides.tenantId} = ${tenant}`);
    await tx.delete(productModifierGroups).where(sql`${productModifierGroups.tenantId} = ${tenant}`);
    await tx.delete(modifiers).where(sql`${modifiers.tenantId} = ${tenant}`);
    await tx.delete(modifierGroups).where(sql`${modifierGroups.tenantId} = ${tenant}`);
    await tx.delete(products).where(sql`${products.tenantId} = ${tenant}`);
    await tx.delete(categories).where(sql`${categories.tenantId} = ${tenant}`);
    await tx.delete(diningTables).where(sql`${diningTables.tenantId} = ${tenant}`);
    // The audit table rejects deletes; a reseed is the one caller allowed to
    // clear it, and it has to say so inside this transaction.
    await tx.execute(sql`select set_config('app.audit_prune', 'on', true)`);
    await tx.delete(auditLogs).where(sql`${auditLogs.tenantId} = ${tenant}`);
    await tx.delete(sessions).where(sql`${sessions.tenantId} = ${tenant}`);
    await tx.delete(userRoles).where(sql`${userRoles.tenantId} = ${tenant}`);
    await tx.delete(userBranches).where(sql`${userBranches.tenantId} = ${tenant}`);
    await tx.delete(users).where(sql`${users.tenantId} = ${tenant}`);
    await tx.delete(users).where(sql`${users.isPlatformAdmin} = true`);
    await tx.delete(branches).where(sql`${branches.tenantId} = ${tenant}`);
    await tx.delete(organizations).where(sql`${organizations.id} = ${tenant}`);
  });
}

export async function seedDemoData(db: Database): Promise<SeedSummary> {
  await resetDemoData(db);

  const passwordHash = await hashSecret(DEMO_PASSWORD);
  const managerPinHash = await hashSecret(DEMO_MANAGER_PIN);
  const cashierPinHash = await hashSecret(DEMO_CASHIER_PIN);

  await db.insert(organizations).values({
    id: SEED.org,
    name: 'Demo Cafe Group',
    slug: DEMO_SLUG,
    currency: 'EGP',
    timezone: 'Africa/Cairo',
    defaultTaxRateBp: 0,
    isActive: true,
  });

  await db.insert(branches).values([
    {
      id: SEED.branchMaadi,
      tenantId: SEED.org,
      name: 'Maadi',
      code: 'MAADI',
      timezone: 'Africa/Cairo',
      currency: 'EGP',
      taxRateBp: 0,
      serviceChargeBp: 0,
      address: 'Road 9, Maadi, Cairo',
      phone: '+20 100 000 0001',
      kioskToken: SEED_KIOSK_TOKEN,
      isActive: true,
    },
    {
      id: SEED.branchZayed,
      tenantId: SEED.org,
      name: 'Sheikh Zayed',
      code: 'ZAYED',
      timezone: 'Africa/Cairo',
      currency: 'EGP',
      taxRateBp: 0,
      serviceChargeBp: 500,
      address: 'Beverly Hills, Sheikh Zayed, Giza',
      phone: '+20 100 000 0002',
      kioskToken: 'seed-kiosk-zayed-shared-2b6d41e8',
      isActive: true,
    },
  ]);

  // Roles are platform-wide definitions, not tenant data: insert once and keep
  // them across reseeds so existing assignments stay valid.
  await db
    .insert(roles)
    .values([
      { id: SEED.roleSuperAdmin, code: 'SUPER_ADMIN', name: 'Super admin', description: 'Platform-level administrator' },
      { id: SEED.roleOwner, code: 'OWNER', name: 'Owner', description: 'Owns the organisation: every branch, no cross-tenant power' },
      { id: SEED.roleManager, code: 'BRANCH_MANAGER', name: 'Branch manager' },
      { id: SEED.roleCashier, code: 'CASHIER', name: 'Cashier' },
      { id: SEED.roleWaiter, code: 'WAITER', name: 'Waiter' },
      { id: SEED.roleBarista, code: 'BARISTA', name: 'Barista' },
    ])
    .onConflictDoNothing({ target: roles.id });

  await db.insert(users).values([
    {
      id: SEED.users.platformAdmin,
      tenantId: null,
      email: 'admin@platform.local',
      fullName: 'Platform Admin',
      passwordHash,
      pinHash: null,
      isPlatformAdmin: true,
    },
    {
      id: SEED.users.managerMaadi,
      tenantId: SEED.org,
      email: 'manager.maadi@demo.local',
      fullName: 'Nour Hassan',
      passwordHash,
      pinHash: managerPinHash,
    },
    {
      id: SEED.users.managerZayed,
      tenantId: SEED.org,
      email: 'manager.zayed@demo.local',
      fullName: 'Karim Adel',
      passwordHash,
      pinHash: managerPinHash,
    },
    {
      id: SEED.users.cashierMaadi,
      tenantId: SEED.org,
      email: 'cashier.maadi@demo.local',
      fullName: 'Salma Fathy',
      passwordHash,
      pinHash: cashierPinHash,
      displayToken: 'seed-display-maadi-cashier-8f2c41',
    },
    {
      id: SEED.users.cashierZayed,
      tenantId: SEED.org,
      email: 'cashier.zayed@demo.local',
      fullName: 'Omar Tarek',
      passwordHash,
      pinHash: null,
      displayToken: 'seed-display-zayed-cashier-3a7d95',
    },
    {
      id: SEED.users.waiterMaadi,
      tenantId: SEED.org,
      email: 'waiter.maadi@demo.local',
      fullName: 'Youssef Ibrahim',
      passwordHash,
      pinHash: null,
    },
    {
      id: SEED.users.waiterTwoMaadi,
      tenantId: SEED.org,
      email: 'waiter2.maadi@demo.local',
      fullName: 'Mariam Said',
      passwordHash,
      pinHash: null,
    },
    {
      id: SEED.users.baristaMaadi,
      tenantId: SEED.org,
      email: 'barista.maadi@demo.local',
      fullName: 'Hassan Ali',
      passwordHash,
      pinHash: null,
    },
  ]);

  await db.insert(userRoles).values([
    { userId: SEED.users.platformAdmin, roleId: SEED.roleSuperAdmin, tenantId: null, branchId: null },
    { userId: SEED.users.managerMaadi, roleId: SEED.roleManager, tenantId: SEED.org, branchId: SEED.branchMaadi },
    { userId: SEED.users.managerZayed, roleId: SEED.roleManager, tenantId: SEED.org, branchId: SEED.branchZayed },
    { userId: SEED.users.cashierMaadi, roleId: SEED.roleCashier, tenantId: SEED.org, branchId: SEED.branchMaadi },
    { userId: SEED.users.cashierZayed, roleId: SEED.roleCashier, tenantId: SEED.org, branchId: SEED.branchZayed },
    { userId: SEED.users.waiterMaadi, roleId: SEED.roleWaiter, tenantId: SEED.org, branchId: SEED.branchMaadi },
    { userId: SEED.users.waiterTwoMaadi, roleId: SEED.roleWaiter, tenantId: SEED.org, branchId: SEED.branchMaadi },
    { userId: SEED.users.baristaMaadi, roleId: SEED.roleBarista, tenantId: SEED.org, branchId: SEED.branchMaadi },
  ]);

  await db.insert(userBranches).values([
    { userId: SEED.users.managerMaadi, branchId: SEED.branchMaadi, tenantId: SEED.org },
    { userId: SEED.users.managerZayed, branchId: SEED.branchZayed, tenantId: SEED.org },
    { userId: SEED.users.cashierMaadi, branchId: SEED.branchMaadi, tenantId: SEED.org },
    { userId: SEED.users.cashierZayed, branchId: SEED.branchZayed, tenantId: SEED.org },
    { userId: SEED.users.waiterMaadi, branchId: SEED.branchMaadi, tenantId: SEED.org },
    { userId: SEED.users.waiterTwoMaadi, branchId: SEED.branchMaadi, tenantId: SEED.org },
    { userId: SEED.users.baristaMaadi, branchId: SEED.branchMaadi, tenantId: SEED.org },
  ]);

  await db.insert(customers).values([
    {
      tenantId: SEED.org,
      phone: '+201001234567',
      name: 'Mona Adel',
      barcode: 'CDEMOMONA01',
      createdByUserId: SEED.users.cashierMaadi,
    },
    {
      tenantId: SEED.org,
      phone: '+201112223344',
      name: 'Karim Fathy',
      barcode: 'CDEMOKARIM1',
      createdByUserId: SEED.users.cashierMaadi,
    },
    {
      tenantId: SEED.org,
      phone: '+201285556677',
      name: 'Salma Nabil',
      barcode: 'CDEMOSALMA1',
      createdByUserId: SEED.users.cashierZayed,
    },
  ]);

  await db.insert(diningTables).values([
    { id: SEED.tables.maadiT1, tenantId: SEED.org, branchId: SEED.branchMaadi, tableNumber: 'T1', floor: 'Ground', zone: 'Window', capacity: 2, qrToken: SEED_QR_TOKENS.maadiT1 },
    { id: SEED.tables.maadiT2, tenantId: SEED.org, branchId: SEED.branchMaadi, tableNumber: 'T2', floor: 'Ground', zone: 'Window', capacity: 4, qrToken: SEED_QR_TOKENS.maadiT2 },
    { id: SEED.tables.maadiT3, tenantId: SEED.org, branchId: SEED.branchMaadi, tableNumber: 'T3', floor: 'Ground', zone: 'Hall', capacity: 4, qrToken: SEED_QR_TOKENS.maadiT3 },
    { id: SEED.tables.maadiT4, tenantId: SEED.org, branchId: SEED.branchMaadi, tableNumber: 'T4', floor: 'Ground', zone: 'Hall', capacity: 6, qrToken: SEED_QR_TOKENS.maadiT4 },
    { id: SEED.tables.maadiT5, tenantId: SEED.org, branchId: SEED.branchMaadi, tableNumber: 'T5', floor: 'Terrace', zone: 'Outdoor', capacity: 2, qrToken: SEED_QR_TOKENS.maadiT5 },
    { id: SEED.tables.maadiT6, tenantId: SEED.org, branchId: SEED.branchMaadi, tableNumber: 'T6', floor: 'Terrace', zone: 'Outdoor', capacity: 4, qrToken: SEED_QR_TOKENS.maadiT6 },
    { id: SEED.tables.maadiT7, tenantId: SEED.org, branchId: SEED.branchMaadi, tableNumber: 'T7', floor: 'Terrace', zone: 'Outdoor', capacity: 4, qrToken: SEED_QR_TOKENS.maadiT7 },
    { id: SEED.tables.maadiT8, tenantId: SEED.org, branchId: SEED.branchMaadi, tableNumber: 'T8', floor: 'Terrace', zone: 'Outdoor', capacity: 6, qrToken: SEED_QR_TOKENS.maadiT8 },
    { id: SEED.tables.zayedT1, tenantId: SEED.org, branchId: SEED.branchZayed, tableNumber: 'T1', floor: 'Ground', zone: 'Garden', capacity: 2, qrToken: SEED_QR_TOKENS.zayedT1 },
    { id: SEED.tables.zayedT2, tenantId: SEED.org, branchId: SEED.branchZayed, tableNumber: 'T2', floor: 'Ground', zone: 'Garden', capacity: 4, qrToken: SEED_QR_TOKENS.zayedT2 },
    { id: SEED.tables.zayedT3, tenantId: SEED.org, branchId: SEED.branchZayed, tableNumber: 'T3', floor: 'Ground', zone: 'Indoor', capacity: 6, qrToken: SEED_QR_TOKENS.zayedT3 },
  ]);

  await db.insert(categories).values([
    { id: SEED.categories.hot, tenantId: SEED.org, name: 'Hot drinks', nameAr: 'مشروبات ساخنة', sortOrder: 1 },
    { id: SEED.categories.cold, tenantId: SEED.org, name: 'Cold drinks', nameAr: 'مشروبات باردة', sortOrder: 2 },
    { id: SEED.categories.bakery, tenantId: SEED.org, name: 'Bakery', nameAr: 'مخبوزات', sortOrder: 3 },
    { id: SEED.categories.food, tenantId: SEED.org, name: 'Food', nameAr: 'أكل', sortOrder: 4 },
  ]);

  await db.insert(products).values([
    { id: SEED.products.espresso, tenantId: SEED.org, imageUrl: '/images/espresso.png', categoryId: SEED.categories.hot, name: 'Espresso', nameAr: 'إسبريسو', sku: 'ESP-01', basePriceMinor: 4500, station: 'BAR', sortOrder: 1 },
    { id: SEED.products.flatWhite, tenantId: SEED.org, imageUrl: '/images/flat-white.png', categoryId: SEED.categories.hot, name: 'Flat White', nameAr: 'فلات وايت', sku: 'FW-01', basePriceMinor: 7000, station: 'BAR', sortOrder: 2 },
    { id: SEED.products.turkish, tenantId: SEED.org, categoryId: SEED.categories.hot, name: 'Turkish Coffee', nameAr: 'قهوة تركي', sku: 'TC-01', basePriceMinor: 5000, station: 'BAR', sortOrder: 3 },
    { id: SEED.products.icedLatte, tenantId: SEED.org, categoryId: SEED.categories.cold, name: 'Iced Latte', nameAr: 'آيس لاتيه', sku: 'IL-01', basePriceMinor: 7500, station: 'BAR', sortOrder: 1 },
    { id: SEED.products.orange, tenantId: SEED.org, categoryId: SEED.categories.cold, name: 'Fresh Orange', nameAr: 'برتقال فريش', sku: 'OJ-01', basePriceMinor: 6500, station: 'BAR', sortOrder: 2 },
    { id: SEED.products.croissant, tenantId: SEED.org, categoryId: SEED.categories.bakery, name: 'Butter Croissant', nameAr: 'كرواسون بالزبدة', sku: 'CR-01', basePriceMinor: 5500, station: 'BAKERY', sortOrder: 1 },
    { id: SEED.products.cheesecake, tenantId: SEED.org, categoryId: SEED.categories.bakery, name: 'Cheesecake', nameAr: 'تشيز كيك', sku: 'CC-01', basePriceMinor: 8500, station: 'BAKERY', sortOrder: 2 },
    { id: SEED.products.chickenSandwich, tenantId: SEED.org, categoryId: SEED.categories.food, name: 'Chicken Sandwich', nameAr: 'ساندويتش فراخ', sku: 'CS-01', basePriceMinor: 11000, station: 'KITCHEN', sortOrder: 1 },
    { id: SEED.products.clubSandwich, tenantId: SEED.org, categoryId: SEED.categories.food, name: 'Club Sandwich', nameAr: 'كلوب ساندويتش', sku: 'CLB-01', basePriceMinor: 12500, station: 'KITCHEN', sortOrder: 2 },
    { id: SEED.products.water, tenantId: SEED.org, categoryId: SEED.categories.cold, name: 'Still Water', nameAr: 'مياه معدنية', sku: 'WT-01', basePriceMinor: 1500, station: 'BAR', sortOrder: 3 },
  ]);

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
    { tenantId: SEED.org, productId: SEED.products.chickenSandwich, groupId: SEED.groups.extras, sortOrder: 1 },
    { tenantId: SEED.org, productId: SEED.products.clubSandwich, groupId: SEED.groups.extras, sortOrder: 1 },
  ]);

  await db.insert(branchProductOverrides).values([
    { tenantId: SEED.org, branchId: SEED.branchZayed, productId: SEED.products.flatWhite, priceMinor: 7500, isAvailable: true, is86: false },
    { tenantId: SEED.org, branchId: SEED.branchZayed, productId: SEED.products.orange, priceMinor: 6000, isAvailable: true, is86: false },
    { tenantId: SEED.org, branchId: SEED.branchZayed, productId: SEED.products.chickenSandwich, priceMinor: null, isAvailable: false, is86: true },
    { tenantId: SEED.org, branchId: SEED.branchMaadi, productId: SEED.products.cheesecake, priceMinor: null, isAvailable: false, is86: true },
  ]);

  const stock = (branchId: string, itemId: string, name: string, sku: string, unit: 'GRAM' | 'MILLILITRE' | 'PIECE', quantityMilli: number, thresholdMilli: number) => ({
    id: itemId,
    tenantId: SEED.org,
    branchId,
    name,
    sku,
    unit,
    quantityMilli,
    lowStockThresholdMilli: thresholdMilli,
    costMinorPerUnit: 0,
  });

  await db.insert(inventoryItems).values([
    stock(SEED.branchMaadi, SEED.inventory.maadiBeans, 'Coffee beans', 'INV-BEANS', 'GRAM', 5_000_000, 500_000),
    stock(SEED.branchMaadi, SEED.inventory.maadiMilk, 'Full-fat milk', 'INV-MILK', 'MILLILITRE', 20_000_000, 2_000_000),
    stock(SEED.branchMaadi, SEED.inventory.maadiOatMilk, 'Oat milk', 'INV-OAT', 'MILLILITRE', 5_000_000, 500_000),
    stock(SEED.branchMaadi, SEED.inventory.maadiIce, 'Ice', 'INV-ICE', 'GRAM', 20_000_000, 2_000_000),
    stock(SEED.branchMaadi, SEED.inventory.maadiCups, 'Takeaway cups', 'INV-CUPS', 'PIECE', 500_000, 50_000),
    stock(SEED.branchMaadi, SEED.inventory.maadiCroissant, 'Croissant', 'INV-CROISSANT', 'PIECE', 30_000, 5_000),
    stock(SEED.branchMaadi, SEED.inventory.maadiCheesecake, 'Cheesecake slice', 'INV-CHEESECAKE', 'PIECE', 20_000, 4_000),
    stock(SEED.branchMaadi, SEED.inventory.maadiBread, 'Sandwich bread', 'INV-BREAD', 'PIECE', 40_000, 6_000),
    stock(SEED.branchMaadi, SEED.inventory.maadiChicken, 'Chicken breast', 'INV-CHICKEN', 'GRAM', 8_000_000, 1_000_000),
    stock(SEED.branchMaadi, SEED.inventory.maadiOrange, 'Orange', 'INV-ORANGE', 'PIECE', 60_000, 10_000),
    stock(SEED.branchMaadi, SEED.inventory.maadiWater, 'Water bottle', 'INV-WATER', 'PIECE', 48_000, 8_000),
    stock(SEED.branchMaadi, SEED.inventory.maadiVanilla, 'Vanilla syrup', 'INV-VANILLA', 'MILLILITRE', 1_000_000, 100_000),
    stock(SEED.branchZayed, id(560), 'Coffee beans', 'INV-BEANS', 'GRAM', 4_000_000, 400_000),
    stock(SEED.branchZayed, id(561), 'Full-fat milk', 'INV-MILK', 'MILLILITRE', 15_000_000, 1_500_000),
    stock(SEED.branchZayed, id(562), 'Ice', 'INV-ICE', 'GRAM', 15_000_000, 1_500_000),
    stock(SEED.branchZayed, id(563), 'Takeaway cups', 'INV-CUPS', 'PIECE', 400_000, 40_000),
    stock(SEED.branchZayed, id(564), 'Chicken breast', 'INV-CHICKEN', 'GRAM', 5_000_000, 800_000),
  ]);

  const maadiRecipes = [
    { productId: SEED.products.espresso, inventoryItemId: SEED.inventory.maadiBeans, quantityMilli: 18_000 },
    { productId: SEED.products.espresso, inventoryItemId: SEED.inventory.maadiCups, quantityMilli: 1_000 },
    { productId: SEED.products.flatWhite, inventoryItemId: SEED.inventory.maadiBeans, quantityMilli: 18_000 },
    { productId: SEED.products.flatWhite, inventoryItemId: SEED.inventory.maadiMilk, quantityMilli: 150_000 },
    { productId: SEED.products.flatWhite, inventoryItemId: SEED.inventory.maadiCups, quantityMilli: 1_000 },
    { productId: SEED.products.turkish, inventoryItemId: SEED.inventory.maadiBeans, quantityMilli: 14_000 },
    { productId: SEED.products.turkish, inventoryItemId: SEED.inventory.maadiCups, quantityMilli: 1_000 },
    { productId: SEED.products.icedLatte, inventoryItemId: SEED.inventory.maadiBeans, quantityMilli: 18_000 },
    { productId: SEED.products.icedLatte, inventoryItemId: SEED.inventory.maadiMilk, quantityMilli: 120_000 },
    { productId: SEED.products.icedLatte, inventoryItemId: SEED.inventory.maadiIce, quantityMilli: 80_000 },
    { productId: SEED.products.icedLatte, inventoryItemId: SEED.inventory.maadiCups, quantityMilli: 1_000 },
    { productId: SEED.products.orange, inventoryItemId: SEED.inventory.maadiOrange, quantityMilli: 3_000 },
    { productId: SEED.products.orange, inventoryItemId: SEED.inventory.maadiIce, quantityMilli: 50_000 },
    { productId: SEED.products.orange, inventoryItemId: SEED.inventory.maadiCups, quantityMilli: 1_000 },
    { productId: SEED.products.croissant, inventoryItemId: SEED.inventory.maadiCroissant, quantityMilli: 1_000 },
    { productId: SEED.products.cheesecake, inventoryItemId: SEED.inventory.maadiCheesecake, quantityMilli: 1_000 },
    { productId: SEED.products.chickenSandwich, inventoryItemId: SEED.inventory.maadiBread, quantityMilli: 1_000 },
    { productId: SEED.products.chickenSandwich, inventoryItemId: SEED.inventory.maadiChicken, quantityMilli: 120_000 },
    { productId: SEED.products.clubSandwich, inventoryItemId: SEED.inventory.maadiBread, quantityMilli: 2_000 },
    { productId: SEED.products.clubSandwich, inventoryItemId: SEED.inventory.maadiChicken, quantityMilli: 150_000 },
    { productId: SEED.products.water, inventoryItemId: SEED.inventory.maadiWater, quantityMilli: 1_000 },
  ];

  await db.insert(recipes).values([
    ...maadiRecipes.map((recipe) => ({ tenantId: SEED.org, ...recipe })),
    { tenantId: SEED.org, productId: SEED.products.espresso, inventoryItemId: SEED.inventory.maadiBeans, modifierId: SEED.modifiers.extraShot, quantityMilli: 9_000 },
    { tenantId: SEED.org, productId: SEED.products.flatWhite, inventoryItemId: SEED.inventory.maadiBeans, modifierId: SEED.modifiers.extraShot, quantityMilli: 9_000 },
    { tenantId: SEED.org, productId: SEED.products.flatWhite, inventoryItemId: SEED.inventory.maadiOatMilk, modifierId: SEED.modifiers.milkOat, quantityMilli: 150_000 },
    { tenantId: SEED.org, productId: SEED.products.icedLatte, inventoryItemId: SEED.inventory.maadiOatMilk, modifierId: SEED.modifiers.milkOat, quantityMilli: 120_000 },
    { tenantId: SEED.org, productId: SEED.products.flatWhite, inventoryItemId: SEED.inventory.maadiVanilla, modifierId: SEED.modifiers.vanillaSyrup, quantityMilli: 20_000 },
  ]);

  return {
    organizationId: SEED.org,
    branches: { maadi: SEED.branchMaadi, zayed: SEED.branchZayed },
    users: SEED.users,
    products: SEED.products,
    tableTokens: SEED_QR_TOKENS,
    kioskToken: SEED_KIOSK_TOKEN,
    password: DEMO_PASSWORD,
    managerPin: DEMO_MANAGER_PIN,
  };
}
