import { describe, expect, it } from 'vitest';

import { pickNewOrders } from '@/lib/alerts/new-orders';

/**
 * What a screen announces.
 *
 * An order passes through the kitchen board many times as it is polled; only the
 * first sighting is news, and an order already finished is not news at all.
 */
describe('pickNewOrders', () => {
  const orders = [
    { id: 'a', status: 'SUBMITTED' },
    { id: 'b', status: 'IN_PREP' },
    { id: 'c', status: 'READY' },
  ];

  it('returns everything the screen has not seen', () => {
    expect(pickNewOrders(new Set(), orders).map((order) => order.id)).toEqual(['a', 'b', 'c']);
  });

  it('skips what it has already announced', () => {
    expect(pickNewOrders(new Set(['a', 'b']), orders).map((order) => order.id)).toEqual(['c']);
  });

  it('only announces the statuses the screen cares about', () => {
    expect(pickNewOrders(new Set(), orders, { announce: ['SUBMITTED'] }).map((order) => order.id)).toEqual(['a']);
  });

  it('says nothing when nothing changed', () => {
    expect(pickNewOrders(new Set(['a', 'b', 'c']), orders)).toEqual([]);
  });
});
