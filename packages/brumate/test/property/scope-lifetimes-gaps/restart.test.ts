// @vitest-environment happy-dom
/**
 * A loader that stops and starts again before the core has loaded, such as a component that
 * mounts, unmounts and mounts again. Each loader has a `serial` promise that the test settles by
 * hand, so the core of an older loader can load before or after that of a newer one.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { click, open, prepare, release } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle, waitForLastCore } from '../support/idle.ts';
import type { LoaderOptions } from '../../../src/runtime/boot.ts';

const page = `<script>
  import { $signal } from 'brumate/signals';

  let n = $signal(0);

  function fail() {
    throw new Error('boom');
  }
</script>

<button class="bump" onClick=(() => n++)>{n}</button>
<button class="fail" onClick=fail>Fail</button>
`;

let prepared: Prepared;
let opened: Opened | undefined;
/** The rejections that nothing handled. */
const rejected: unknown[] = [];
function reject(reason: unknown): void {
  rejected.push(reason);
}

beforeAll(() => {
  prepared = prepare('restart', page);
  process.on('unhandledRejection', reject);
});

afterAll(() => {
  process.off('unhandledRejection', reject);
  release(prepared);
});

afterEach(() => {
  opened?.stop();
  opened = undefined;
  rejected.length = 0;
});

interface Loaders {
  /** Settles the `serial` of each loader, in the given order. */
  settle: (order: number[]) => Promise<void>;
  /** The loader of each error that reached an `onError`. */
  reported: number[];
}

/**
 * Starts `total` loaders one after the other, each stopped before the next, with a click while
 * each one listens. `stopLast` stops the last one too.
 */
async function startLoaders(total: number, stopLast = false): Promise<Loaders> {
  const settlers: (() => void)[] = [];
  const reported: number[] = [];
  opened = await open(
    prepared,
    {},
    {
      begin: (start) => {
        let stop = (): void => {};
        for (let index = 0; index < total; index++) {
          stop();
          const serial = new Promise<object>((done) => {
            settlers.push(() => done({}));
          });
          const more: Partial<LoaderOptions> = {
            serial: () => serial,
            onError: () => reported.push(index),
          };
          stop = start(more);
          click('.bump');
        }
        if (stopLast) {
          stop();
        }
        return stop;
      },
    },
  );
  return {
    reported,
    async settle(order) {
      for (const index of order) {
        settlers[index]!();
        // The core of that loader, and the handlers that wait for it, run before the next one.
        // oxlint-disable-next-line no-await-in-loop
        await waitForLastCore();
        // oxlint-disable-next-line no-await-in-loop
        await new Promise((done) => setTimeout(done, 20));
      }
    },
  };
}

function count(): string {
  return document.querySelector('.bump')!.textContent!;
}

const orders: [string, number[]][] = [
  ['the first loader first', [0, 1]],
  ['the second loader first', [1, 0]],
  ['the first of three loaders first', [0, 1, 2]],
  ['the last of three loaders first', [2, 1, 0]],
  ['the second of three loaders first', [1, 0, 2]],
];

describe('a restart before the core loads', () => {
  it.each(orders)(
    'runs each click once and keeps the newest options, with %s',
    async (_, order) => {
      const loaders = await startLoaders(order.length);
      await loaders.settle(order);
      await idle();
      expect(count()).toBe(String(order.length));
      // The options and listeners of the newest loader are the ones that run.
      click('.bump');
      await idle();
      expect(count()).toBe(String(order.length + 1));
      click('.fail');
      await idle();
      expect(loaders.reported).toEqual([order.length - 1]);
      expect(rejected).toEqual([]);
    },
  );

  it.each(orders)('stops the core after the last stop, with %s', async (_, order) => {
    const loaders = await startLoaders(order.length, true);
    await loaders.settle(order);
    await idle();
    expect(count()).toBe(String(order.length));
    // A core that reads records has a `push` of its own on the queue.
    expect(Object.hasOwn((globalThis as { $brm?: unknown[] }).$brm!, 'push')).toBe(false);
    expect(rejected).toEqual([]);
  });

  it('stops a core that runs before the newer loader calls init', async () => {
    let start!: (more: Partial<LoaderOptions>) => () => void;
    let stop!: () => void;
    opened = await open(
      prepared,
      {},
      {
        begin: (startLoader) => {
          start = startLoader;
          stop = startLoader();
          return () => stop();
        },
      },
    );
    await waitForLastCore();
    const queue = (globalThis as { $brm?: unknown[] }).$brm!;
    expect(Object.hasOwn(queue, 'push'), 'the core reads records').toBe(true);
    let settle!: () => void;
    const serial = new Promise<object>((done) => {
      settle = () => done({});
    });
    stop();
    stop = start({ serial: () => serial });
    await new Promise((done) => setTimeout(done, 20));
    expect(Object.hasOwn(queue, 'push'), 'records wait for the newer loader').toBe(false);
    settle();
    await new Promise((done) => setTimeout(done, 20));
    expect(Object.hasOwn(queue, 'push')).toBe(true);
    expect(rejected).toEqual([]);
  });

  it('leaves the newer loader on when an old loader stops again', async () => {
    let first!: () => void;
    opened = await open(
      prepared,
      {},
      {
        begin: (start) => {
          first = start();
          first();
          return start();
        },
      },
    );
    await waitForLastCore();
    first();
    await new Promise((done) => setTimeout(done, 20));
    const queue = (globalThis as { $brm?: unknown[] }).$brm!;
    expect(Object.hasOwn(queue, 'push'), 'the core reads records').toBe(true);
  });

  it('keeps one marker observer when two loaders call init', async () => {
    const loaders = await startLoaders(2, true);
    await loaders.settle([0, 1]);
    const { comments } = await import('../../../src/runtime/client/state.ts');
    // Every observer is off after the last stop, so a marker that comes now is not indexed.
    document.body.append(document.createComment('i987654'));
    await new Promise((done) => setTimeout(done, 20));
    expect(comments.has('i987654')).toBe(false);
  });
});
