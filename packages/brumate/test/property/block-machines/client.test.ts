// @vitest-environment happy-dom
/**
 * Machine of `#client` with a fallback (BLK-05).
 *
 * | State    | Command   | Next state | Page                                              |
 * | -------- | --------- | ---------- | ------------------------------------------------- |
 * | waiting  | `inc`     | waiting    | the fallback stays and shows the current count    |
 * | waiting  | `release` | ready      | the body replaces the fallback once, current count |
 * | ready    | `inc`     | ready      | the body shows the current count, no fallback     |
 *
 * The body reads an async memo, so it is ready when the memo has loaded. The test holds the
 * load with the memo gate until `release`. The count lives in the page and is written by a
 * button outside the block.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { check, click, gate, longTest, open, prepare, release, settleTo } from './harness.ts';
import type { Opened, Prepared } from './harness.ts';
import { idle } from '../support/idle.ts';

const source = `<script>
  import { $memo, $signal } from 'brumate/signals';
  import { load } from './gate.ts';

  let count = $signal(0);
</script>

<button class="inc" onClick=(() => count++)>Inc</button>
<main>
  #client ('visible') {
    <script>
      const data = $memo(load(7));
    </script>
    <p class="late">Late {count} {data.name}</p>
  } #else {
    <p class="fallback">Loading {count}</p>
  }
  <footer>end</footer>
</main>
`;

/** The callbacks of the observers that the page makes, which the test calls. */
const observers: IntersectionObserverCallback[] = [];
const original = globalThis.IntersectionObserver;

class Observer {
  constructor(callback: IntersectionObserverCallback) {
    observers.push(callback);
  }
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

const prepared: { page?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  globalThis.IntersectionObserver = Observer as unknown as typeof IntersectionObserver;
  prepared.page = prepare('client', source);
});
afterAll(() => {
  globalThis.IntersectionObserver = original;
  if (prepared.page) {
    release(prepared.page);
  }
});
afterEach(() => {
  opened?.stop();
  opened = undefined;
  observers.length = 0;
});

/** The fallback and the body that are in the page. */
function actual(): string {
  const parts: string[] = [];
  for (const element of document.querySelectorAll('main > p')) {
    parts.push(element.textContent!);
  }
  return parts.join('|');
}

describe('#client machine', { timeout: longTest }, () => {
  it('keeps the fallback until the body is ready, then replaces it once with the current count', async () => {
    // `before` and `after` are the numbers of `inc` before and after the release.
    await assertProperty(
      fc.record({ before: fc.nat({ max: 4 }), after: fc.nat({ max: 3 }) }),
      async ({ before, after }) => {
        opened = await open(prepared.page!, {});
        check(actual() === 'Loading 0', `start: ${actual()}`);
        let count = 0;
        // The block shows its body when its next element is visible.
        for (const callback of observers) {
          callback(
            [{ isIntersecting: true } as IntersectionObserverEntry],
            {} as IntersectionObserver,
          );
        }
        // The body renders and starts its load, which the test holds.
        await settleTo(() => String(gate().loads.length), '1');
        for (let step = 0; step < before; step++) {
          count++;
          click('.inc');
          // oxlint-disable-next-line no-await-in-loop
          await settleTo(actual, `Loading ${count}`);
          check(actual() === `Loading ${count}`, `waiting: ${actual()}`);
        }
        check(actual() === `Loading ${count}`, `before the load settles: ${actual()}`);
        gate().loads[0]!.done({ name: 'data' });
        await settleTo(actual, `Late ${count} data`);
        check(actual() === `Late ${count} data`, `ready: ${actual()}`);
        for (let step = 0; step < after; step++) {
          count++;
          click('.inc');
          // oxlint-disable-next-line no-await-in-loop
          await settleTo(actual, `Late ${count} data`);
          check(actual() === `Late ${count} data`, `after: ${actual()}`);
        }
        expect(document.querySelectorAll('.fallback')).toHaveLength(0);
        // A block that shows its body does not render it again.
        const shown = document.querySelector('.late');
        for (const callback of observers) {
          callback(
            [{ isIntersecting: true } as IntersectionObserverEntry],
            {} as IntersectionObserver,
          );
        }
        await idle();
        check(document.querySelector('.late') === shown, 'the body rendered again');
      },
    );
  });
});
