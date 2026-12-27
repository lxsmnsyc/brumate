// @vitest-environment happy-dom
/**
 * A rejection that several places of one scope wait for (BLK-15).
 *
 * The page has no `#try`, so each report of an error reaches `onError`. Each row that the
 * browser renders has one load, and three places of the row wait for it. A command adds a row
 * or settles a load.
 *
 * Checks after each command: `onError` got each rejected load once, and no other error.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { idle } from '../support/idle.ts';
import { assertProperty } from '../support/run.ts';
import { click, errors, gate, longTest, open, prepare, release, settleTo } from './harness.ts';
import type { Opened, Prepared } from './harness.ts';

const source = `<script>
  import { $signal } from 'brumate/signals';
  import { load } from './gate.ts';

  let id = 0;
  let rows = $signal<{ id: number; value: Promise<string> }[]>([]);

  // A call can return a promise, so the markup waits for its value.
  function same(value: Promise<string>): Promise<string> {
    return value;
  }
</script>

<button class="next" onClick=(() => {
  id++;
  rows = [...rows, { id, value: load(id).then((found) => found.name) }];
})>Next</button>
<main>
  #for (row of rows by row.id) {
    <p title=(same(row.value))>{same(row.value)}</p>
    <b>{same(row.value)}</b>
  }
</main>
`;

const commands = fc.array(
  fc.oneof(
    fc.constant({ kind: 'next' as const }),
    fc.record({
      kind: fc.constant('settle' as const),
      pick: fc.nat({ max: 5 }),
      ok: fc.boolean(),
    }),
  ),
  { minLength: 1, maxLength: 10 },
);

const prepared: { page?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('reject-once', source);
});
afterAll(() => prepared.page && release(prepared.page));
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

function reported(): string {
  return errors.map(String).join();
}

describe('the rejection of a shared promise', { timeout: longTest }, () => {
  it('reaches onError once, however many places of the scope wait for it', async () => {
    await assertProperty(commands, async (steps) => {
      opened = await open(prepared.page!, {});
      const expected: string[] = [];
      const settled = new Set<object>();
      let started = 0;
      for (const step of steps) {
        if (step.kind === 'next') {
          click('.next');
          started++;
          // oxlint-disable-next-line no-await-in-loop
          await settleTo(() => String(gate().loads.length), String(started));
        } else {
          const pending = gate().loads.filter((load) => !settled.has(load));
          if (pending.length === 0) {
            continue;
          }
          const load = pending[step.pick % pending.length]!;
          settled.add(load);
          if (step.ok) {
            load.done({ name: `v${load.id}` });
          } else {
            load.fail(new Error(`boom${load.id}`));
            expected.push(`Error: boom${load.id}`);
          }
        }
        // oxlint-disable-next-line no-await-in-loop
        await settleTo(reported, expected.join());
        // oxlint-disable-next-line no-await-in-loop
        await idle();
        expect(reported()).toBe(expected.join());
      }
    });
  });
});

const reader = `<script>
  import { $props } from 'brumate/signals';

  const { value } = $props<{ value: Promise<string> }>();
</script>

<p>{value}</p>
`;

const readers = `<script>
  import { $signal } from 'brumate/signals';
  import Reader from './Reader.brm';
  import { load } from './gate.ts';

  let value = $signal<Promise<string> | null>(null);
</script>

<button class="next" onClick=(() => {
  value = load(1).then((found) => found.name);
})>Next</button>
#if (value) {
  <Reader {value} />
  <Reader {value} />
}
`;

describe('the rejection of a promise of two components', { timeout: longTest }, () => {
  it('reaches onError for each scope that waits for it', async () => {
    const page = prepare('reject-scopes', readers, { 'Reader.brm': reader });
    opened = await open(page, {});
    click('.next');
    await settleTo(() => String(gate().loads.length), '1');
    gate().loads[0]!.fail(new Error('boom'));
    await idle();
    // One for each reader: each one is a scope.
    expect(errors.map(String)).toEqual(Array.from({ length: 2 }, () => 'Error: boom'));
    opened.stop();
    opened = undefined;
    release(page);
  });
});
