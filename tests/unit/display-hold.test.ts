import { afterEach, describe, expect, it } from 'vitest';

import { finishedHoldMs } from '@/server/services/display';

/**
 * How long a finished order stays on the customer screen. The default is what a
 * cafe gets without touching anything; DISPLAY_HOLD_SECONDS still overrides it,
 * and a value that is not a number must not turn the screen into a permanent
 * picture of the last order.
 */
describe('display hold', () => {
  const original = process.env.DISPLAY_HOLD_SECONDS;
  afterEach(() => {
    if (original === undefined) delete process.env.DISPLAY_HOLD_SECONDS;
    else process.env.DISPLAY_HOLD_SECONDS = original;
  });

  it('holds five seconds when nothing is set', () => {
    delete process.env.DISPLAY_HOLD_SECONDS;
    expect(finishedHoldMs()).toBe(5000);
  });

  it('takes the number from the environment', () => {
    process.env.DISPLAY_HOLD_SECONDS = '12';
    expect(finishedHoldMs()).toBe(12_000);
  });

  it('allows zero, for a screen that clears at once', () => {
    process.env.DISPLAY_HOLD_SECONDS = '0';
    expect(finishedHoldMs()).toBe(0);
  });

  it('falls back to the default when the value is not a number', () => {
    process.env.DISPLAY_HOLD_SECONDS = 'ten';
    expect(finishedHoldMs()).toBe(5000);
  });
});
