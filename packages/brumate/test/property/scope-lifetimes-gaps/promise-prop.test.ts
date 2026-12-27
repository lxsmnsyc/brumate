// @vitest-environment happy-dom
/**
 * A promise prop on a resumed page, end to end (SCP-14). The parent passes a promise that the
 * server streams, and the child awaits it in a handler. Before and after the promise settles, the
 * slot of the prop in the child stays a promise, and the child reads the value from it. The
 * resume tests of `resume.test.ts` ("promise props") are the precedent.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { assertProperty } from '../support/run.ts';
import { click, open, pause, prepare, release } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { waitForHandlers, waitForLastCore, idle } from '../support/idle.ts';

const page = `<script module>
  let open: (value: string) => void = () => {};

  function arm(): Promise<string> {
    return new Promise<string>((resolve) => {
      open = resolve;
    });
  }

  export let later = arm();

  export function reset(): void {
    later = arm();
  }

  export function release(value: string): void {
    open(value);
  }
</script>

<script>
  import Child from './Child.brm';
</script>

<Child value=(later) />
`;

const child = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { value } = $props<{ value: Promise<string> }>();
  let n = $signal(0);

  async function wait() {
    ((globalThis as { reads?: unknown[] }).reads ??= []).push(await value);
  }
</script>

<button class="await" onClick=wait>Await</button>
<button class="bump" onClick=(() => n++)>{n}</button>
`;

let prepared: Prepared;
let opened: Opened | undefined;

beforeAll(() => {
  prepared = prepare('promise-prop', page, { 'Child.brm': child });
});

afterAll(() => {
  release(prepared);
});

afterEach(() => {
  opened?.stop();
  opened = undefined;
  delete (globalThis as { reads?: unknown }).reads;
});

function reads(): unknown[] {
  return ((globalThis as { reads?: unknown[] }).reads ??= []);
}

/** `start()`, `stop()` and `start()` in one turn. */
function restarted(start: () => () => void): () => void {
  start()();
  return start();
}

/** Clicks, settles the promise and streams its record. Returns what the handler read. */
async function readAfterStream(restart: boolean): Promise<unknown[]> {
  const server = await import(
    /* @vite-ignore */ pathToFileURL(join(prepared.dir, 'Page.brm.ts')).href
  );
  server.reset();
  opened = await open(prepared, {}, { lateChunks: true, begin: restart ? restarted : undefined });
  click('.await');
  await waitForHandlers();
  server.release('Ada');
  await opened.stream();
  // The record of the chunk settles the promise at once, so one turn runs the handler.
  await pause(0);
  return reads();
}

describe('a promise prop on a resumed page (SCP-14)', { timeout: 120_000 }, () => {
  it('stays a promise in the child, whether it settles before or after the clicks', async () => {
    await assertProperty(
      fc.record({
        // The clicks of the await button before the promise settles, and after.
        early: fc.integer({ min: 0, max: 2 }),
        late: fc.integer({ min: 0, max: 2 }),
        bumps: fc.integer({ min: 0, max: 2 }),
      }),
      async ({ early, late, bumps }) => {
        opened?.stop();
        delete (globalThis as { reads?: unknown }).reads;
        // The module of the page, which `open` reuses: it resets modules only after its render.
        const server = await import(
          /* @vite-ignore */ pathToFileURL(join(prepared.dir, 'Page.brm.ts')).href
        );
        server.reset();
        opened = await open(prepared, {}, { lateChunks: true });
        const state = await import('../../../src/runtime/client/state.ts');
        for (let count = 0; count < early; count++) {
          click('.await');
        }
        for (let count = 0; count < bumps; count++) {
          click('.bump');
        }
        // The handlers run, and each await handler waits for the promise.
        await waitForHandlers();
        expect(reads(), 'nothing is read before it settles').toEqual([]);
        server.release('Ada');
        await opened.stream();
        for (let count = 0; count < late; count++) {
          click('.await');
        }
        await idle();
        // The slot of the prop is a plain promise in the child.
        const plain = [...state.scopes.values()].filter((scope) => scope.plain?.size);
        expect(plain.length, 'the child holds a promise prop').toBe(1);
        const holder = plain[0]!;
        const slot = [...holder.plain!][0]!;
        expect(reads()).toEqual(Array.from({ length: early + late }, () => 'Ada'));
        // It settled, and the slot is still the promise, not the value.
        expect(holder.s[slot], 'the slot after it settled').toBeInstanceOf(Promise);
        expect(holder.plain!.has(slot)).toBe(true);
      },
      { runs: 15 },
    );
  });

  it('reads a promise that settles after one start', async () => {
    expect(await readAfterStream(false)).toEqual(['Ada']);
  });

  // `start()`, `stop()` and `start()` in one turn, such as a component that mounts, unmounts and
  // mounts again. The `stop` must not stop the core that the second loader started.
  it('reads a promise that settles after a restart before the core started', async () => {
    expect(await readAfterStream(true)).toEqual(['Ada']);
  });

  it('leaves the core stopped after a restart and a stop before the core started', async () => {
    const server = await import(
      /* @vite-ignore */ pathToFileURL(join(prepared.dir, 'Page.brm.ts')).href
    );
    server.reset();
    opened = await open(
      prepared,
      {},
      {
        lateChunks: true,
        begin: (start) => {
          const stop = restarted(start);
          stop();
          return stop;
        },
      },
    );
    await waitForLastCore();
    // A core that reads records has a `push` of its own on the queue.
    const queue = (globalThis as { $brm?: unknown[] }).$brm!;
    expect(Object.hasOwn(queue, 'push')).toBe(false);
    const waiting = queue.length;
    server.release('Ada');
    await opened.stream();
    expect(queue.length, 'records that stream in wait').toBeGreaterThan(waiting);
  });

  it('is a promise from the first render of the page', () => {
    expect(prepared.ids.size).toBe(2);
  });
});
