import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SEED } from '@/db/seed-data';
import {
  createGroup,
  createModifier,
  deleteGroup,
  deleteModifier,
  listModifierGroups,
  setProductGroups,
  updateGroup,
  updateModifier,
} from '@/server/services/modifier-admin';
import { actorFor, closeDb, db, seed } from '../helpers/db';

/**
 * The choice groups behind an item: size, sugar, extras.
 *
 * What matters here is that the screen and the till cannot end up disagreeing:
 * a group an item offers cannot vanish from under it, a price difference may be
 * negative (no milk is cheaper), and the link between an item and its groups is
 * replaced as a whole so the screen is the truth.
 */

beforeAll(async () => {
  await seed();
});
afterAll(async () => {
  await closeDb();
});

const unique = () => `G${Date.now().toString().slice(-6)}${Math.random().toString(36).slice(2, 4)}`;

describe('modifier administration', () => {
  it('creates a group and lists it with its options', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const name = unique();
    const group = await createGroup(db(), { actor: manager, name, nameAr: 'سكر', isRequired: true, minSelect: 1, maxSelect: 1 });
    await createModifier(db(), { actor: manager, groupId: group.id, name: 'Extra sugar', nameAr: 'سكر زيادة', priceDeltaMinor: 1000 });

    const listed = await listModifierGroups(db(), { actor: manager });
    const found = listed.find((entry) => entry.id === group.id)!;
    expect(found.name).toBe(name);
    expect(found.isRequired).toBe(true);
    expect(found.modifiers).toHaveLength(1);
    expect(found.modifiers[0]!.priceDeltaMinor).toBe(1000);
  });

  it('keeps a negative price difference, so taking the milk out is a discount', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const group = await createGroup(db(), { actor: manager, name: unique(), maxSelect: 1 });
    const option = await createModifier(db(), {
      actor: manager,
      groupId: group.id,
      name: 'No milk',
      nameAr: 'من غير حليب',
      priceDeltaMinor: -500,
    });
    const listed = await listModifierGroups(db(), { actor: manager });
    const found = listed.find((entry) => entry.id === group.id)!;
    expect(found.modifiers.find((entry) => entry.id === option.id)!.priceDeltaMinor).toBe(-500);
  });

  it('refuses two groups with the same name', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const name = unique();
    await createGroup(db(), { actor: manager, name });
    await expect(createGroup(db(), { actor: manager, name })).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('refuses a minimum larger than the maximum', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    await expect(
      createGroup(db(), { actor: manager, name: unique(), minSelect: 3, maxSelect: 1 }),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('links a product to its groups and replaces the list as a whole', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const size = await createGroup(db(), { actor: manager, name: unique(), maxSelect: 1 });
    const sugar = await createGroup(db(), { actor: manager, name: unique(), maxSelect: 2 });

    await setProductGroups(db(), { actor: manager, productId: SEED.products.flatWhite, groupIds: [size.id, sugar.id] });
    let listed = await listModifierGroups(db(), { actor: manager });
    expect(listed.find((entry) => entry.id === size.id)!.productIds).toContain(SEED.products.flatWhite);
    expect(listed.find((entry) => entry.id === sugar.id)!.productIds).toContain(SEED.products.flatWhite);

    await setProductGroups(db(), { actor: manager, productId: SEED.products.flatWhite, groupIds: [size.id] });
    listed = await listModifierGroups(db(), { actor: manager });
    expect(listed.find((entry) => entry.id === size.id)!.productIds).toContain(SEED.products.flatWhite);
    expect(listed.find((entry) => entry.id === sugar.id)!.productIds).not.toContain(SEED.products.flatWhite);
  });

  it('will not delete a group an item still offers, and deletes it once detached', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const group = await createGroup(db(), { actor: manager, name: unique(), maxSelect: 1 });
    await setProductGroups(db(), { actor: manager, productId: SEED.products.flatWhite, groupIds: [group.id] });

    await expect(deleteGroup(db(), { actor: manager, groupId: group.id })).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    await setProductGroups(db(), { actor: manager, productId: SEED.products.flatWhite, groupIds: [] });
    await deleteGroup(db(), { actor: manager, groupId: group.id });
    const listed = await listModifierGroups(db(), { actor: manager });
    expect(listed.some((entry) => entry.id === group.id)).toBe(false);
  });

  it('edits a group and an option, and removes an option', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const group = await createGroup(db(), { actor: manager, name: unique(), maxSelect: 1 });
    await updateGroup(db(), { actor: manager, groupId: group.id, name: `${group.id.slice(0, 4)}renamed`, maxSelect: 3, isRequired: true, minSelect: 1 });

    const option = await createModifier(db(), { actor: manager, groupId: group.id, name: 'Large', priceDeltaMinor: 500 });
    await updateModifier(db(), { actor: manager, modifierId: option.id, name: 'Large cup', priceDeltaMinor: 700 });

    let listed = await listModifierGroups(db(), { actor: manager });
    let found = listed.find((entry) => entry.id === group.id)!;
    expect(found.maxSelect).toBe(3);
    expect(found.isRequired).toBe(true);
    expect(found.modifiers[0]!.name).toBe('Large cup');
    expect(found.modifiers[0]!.priceDeltaMinor).toBe(700);

    await deleteModifier(db(), { actor: manager, modifierId: option.id });
    listed = await listModifierGroups(db(), { actor: manager });
    found = listed.find((entry) => entry.id === group.id)!;
    expect(found.modifiers).toHaveLength(0);
  });

  it('turns "required" with a minimum of zero into a minimum of one', async () => {
    // The screen can send exactly this pair: the required box ticked and the
    // number left at zero. The database refuses it, so the service settles it
    // before the insert instead of letting a 500 out of the API.
    const manager = await actorFor('manager.maadi@demo.local');
    const group = await createGroup(db(), { actor: manager, name: unique(), isRequired: true, minSelect: 0, maxSelect: 1 });

    let listed = await listModifierGroups(db(), { actor: manager });
    let found = listed.find((entry) => entry.id === group.id)!;
    expect(found.isRequired).toBe(true);
    expect(found.minSelect).toBe(1);

    await updateGroup(db(), { actor: manager, groupId: group.id, isRequired: true, minSelect: 0 });
    listed = await listModifierGroups(db(), { actor: manager });
    found = listed.find((entry) => entry.id === group.id)!;
    expect(found.minSelect).toBe(1);
    expect(found.isRequired).toBe(true);
  });

  it('makes a group with a minimum of one required', async () => {
    const manager = await actorFor('manager.maadi@demo.local');
    const group = await createGroup(db(), { actor: manager, name: unique(), isRequired: false, minSelect: 2, maxSelect: 3 });
    const listed = await listModifierGroups(db(), { actor: manager });
    const found = listed.find((entry) => entry.id === group.id)!;
    expect(found.isRequired).toBe(true);
    expect(found.minSelect).toBe(2);
  });

  it('does not let a cashier change the choices', async () => {
    const cashier = await actorFor('cashier.maadi@demo.local');
    await expect(createGroup(db(), { actor: cashier, name: unique() })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('what an option costs on one item', () => {
  it('prices the option for that item, and the bill follows', async () => {
    const { setProductModifierPrices, productModifierPriceMap } = await import('@/server/services/modifier-admin');
    const { createStaffOrder } = await import('@/server/services/create-order');
    const actor = await actorFor('manager.maadi@demo.local');

    await setProductModifierPrices(db(), {
      actor,
      productId: SEED.products.espresso,
      prices: [{ modifierId: SEED.modifiers.extraShot, priceDeltaMinor: 900 }],
    });
    const map = await productModifierPriceMap(db(), { actor });
    expect(map[SEED.products.espresso]?.[SEED.modifiers.extraShot]).toBe(900);

    const result = await createStaffOrder(db(), {
      actor: await actorFor('waiter.maadi@demo.local'),
      idempotencyKey: `idem-modprice-${Date.now()}`,
      input: {
        branchId: SEED.branchMaadi,
        source: 'WAITER',
        serviceType: 'TAKEAWAY',
        status: 'SUBMITTED',
        items: [{ productId: SEED.products.espresso, quantity: 1, modifierIds: [SEED.modifiers.extraShot] }],
      },
    });

    const line = result.order.items[0];
    expect(line?.modifiers[0]?.priceDeltaMinor).toBe(900);
    // 45.00 base + 9.00 extra, and the line total agrees with the snapshot.
    expect(line?.modifiersTotalMinor).toBe(900);
    expect(line?.lineTotalMinor).toBe(5400);
  });

  it('refuses a price for an option the item does not offer', async () => {
    const { setProductModifierPrices } = await import('@/server/services/modifier-admin');
    const actor = await actorFor('manager.maadi@demo.local');
    await expect(
      setProductModifierPrices(db(), {
        actor,
        productId: SEED.products.espresso,
        prices: [{ modifierId: SEED.modifiers.sizeLarge, priceDeltaMinor: 500 }],
      }),
    ).rejects.toThrow(/not on this item/);
  });
});
