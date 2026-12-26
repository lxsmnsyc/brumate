/**
 * The start of the load of an awaited memo (BLK-17).
 *
 * A load that throws becomes a rejected promise, and no rejection is left unhandled before the
 * `await` waits for it. The test runner fails a file for one that is.
 */
import { describe, expect, it } from 'vitest';
import { after, started } from '../../../src/runtime/client/waits.ts';

/** A turn, after which Node reports a rejection that nothing handles. */
function turn(): Promise<void> {
  return new Promise((done) => setTimeout(done, 5));
}

describe('a load that starts before its await', () => {
  it('gives a throw and a rejection to the await, and leaves neither unhandled', async () => {
    const thrown = new Error('thrown');
    const rejected = new Error('rejected');
    const loads = [
      started(() => {
        throw thrown;
      }),
      started(() => Promise.reject(rejected)),
    ];
    const next = after([loads[0]], () => 'not reached');
    await turn();
    await expect(loads[0]).rejects.toBe(thrown);
    await expect(loads[1]).rejects.toBe(rejected);
    await expect(next).rejects.toBe(thrown);
  });
});
