// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { clearLog, dropLog, loadPages, pageRuns, readLog } from './support.ts';

const parent = `<script>
  import Child from './Child.brm';
  import { $bind, $effect, $memo, $signal } from 'brumate/signals';
  import { clean, run, tick } from './ticks.ts';

  let s0 = $signal(1);
  let s1 = $signal(2);
  const m0 = $memo(tick('m0', 1, [s0, s1]));
  $effect(() => {
    run('e0', [m0, s0]);
    return () => clean('e0');
  });
</script>

<p class="v-m0">{m0}</p>
<Child a=$bind(s0) b=$bind(s1) />
`;

const child = `<script>
  import { $effect, $memo, $props } from 'brumate/signals';
  import { clean, run, tick } from './ticks.ts';

  let { a, b } = $props<{ a: Bindable<number>; b: Bindable<number> }>();
  const c0 = $memo(tick('c0', 1, [a, b]));
  $effect(() => {
    run('f0', [c0, b]);
    return () => clean('f0');
  });

  function go() {
    const deltas = (globalThis as any).pendingBind as number[];
    // Both reads come before both writes: a read between them would settle the memos early.
    const nextA = a + deltas[0]!;
    const nextB = b + deltas[1]!;
    a = nextA;
    b = nextB;
  }
</script>

<button class="go" onClick=go>Go</button>
<p class="v-c0">{c0}</p>
`;

// A binding of the child (a call in its markup) writes a prop that is bound to a state of the
// parent while the pass runs. The write queues a memo of a shallower scope, which must still run.
const mirrorParent = `<script>
  import Child from './Child.brm';
  import { $bind, $memo, $signal } from 'brumate/signals';
  import { tick } from './ticks.ts';

  let s0 = $signal(1);
  let s1 = $signal(2);
  const m0 = $memo(tick('m0', 1, [s0, s1]));
</script>

<p class="v-m0">{m0}</p>
<Child a=$bind(s0) b=$bind(s1) />
`;

const mirrorChild = `<script>
  import { $props } from 'brumate/signals';

  let { a, b } = $props<{ a: Bindable<number>; b: Bindable<number> }>();

  function mirror(value: number): number {
    if (b !== value * 2) {
      b = value * 2;
    }
    return value;
  }

  function go() {
    a = a + (globalThis as any).pendingBind[0]!;
  }
</script>

<button class="go" onClick=go>Go</button>
<p class="v-a">{mirror(a)}</p>
`;

describe('update order with writes into the parent', () => {
  // A child writes two props that are bound to states of its parent, in one handler. Both
  // slots change in one pass: each memo of the parent and of the child runs once with both new
  // values, and each effect runs once after them, the child effect before the parent effect.
  it('updates the parent and the child once for a write through $bind', async () => {
    await assertProperty(
      fc.array(
        fc
          .tuple(fc.integer({ min: 0, max: 5 }), fc.integer({ min: 0, max: 5 }))
          .filter(([first, second]) => first + second > 0),
        { minLength: 1, maxLength: 3 },
      ),
      async (clicks) => {
        const pages = await loadPages({ 'Page.brm': parent, 'Child.brm': child });
        try {
          let s0 = 1;
          let s1 = 2;
          let ran = false;
          for (const [first, second] of clicks) {
            clearLog();
            s0 += first;
            s1 += second;
            (globalThis as { pendingBind?: unknown }).pendingBind = [first, second];
            document.querySelector('.go')!.dispatchEvent(new Event('click', { bubbles: true }));
            // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
            await vi.waitFor(
              () => {
                expect(document.querySelector('.v-m0')!.textContent).toBe(String(1 + s0 + s1));
                expect(document.querySelector('.v-c0')!.textContent).toBe(String(1 + s0 + s1));
              },
              { timeout: 5000 },
            );
            // oxlint-disable-next-line no-await-in-loop -- Let a pass that the page does not show finish.
            await new Promise((done) => setTimeout(done, 15));
            const log = readLog();
            const names = log.filter((entry) => entry.kind !== 'clean');
            const sums = 1 + s0 + s1;
            expect(names.map(({ name, reads }) => ({ name, reads })).toSorted(byName)).toEqual([
              { name: 'c0', reads: [s0, s1] },
              { name: 'e0', reads: [sums, s0] },
              { name: 'f0', reads: [sums, s1] },
              { name: 'm0', reads: [s0, s1] },
            ]);
            // Memos before effects, and the child effect before the parent effect.
            const last = (kind: string, prefix: string): number =>
              log.findLastIndex((entry) => entry.kind === kind && entry.name.startsWith(prefix));
            const earliest = (kind: string, prefix: string): number =>
              log.findIndex((entry) => entry.kind === kind && entry.name.startsWith(prefix));
            expect(Math.max(last('memo', 'c'), last('memo', 'm'))).toBeLessThan(
              earliest('run', 'f'),
            );
            expect(earliest('run', 'f')).toBeLessThan(earliest('run', 'e'));
            // The cleanup of the run before comes once for each effect, before its next run.
            expect(log.filter((entry) => entry.kind === 'clean').length).toBe(ran ? 2 : 0);
            ran = true;
          }
        } finally {
          pages.stop();
          dropLog();
        }
      },
      { runs: pageRuns() },
    );
  }, 300_000);

  // A child binding writes a bound prop during the pass: the memo of the parent that reads it
  // runs after the write, so the page ends with the values of a from-scratch evaluation.
  it('runs a parent memo that a write of a child binding queued', async () => {
    await assertProperty(
      fc.array(fc.integer({ min: 1, max: 5 }), { minLength: 1, maxLength: 3 }),
      async (clicks) => {
        const pages = await loadPages({ 'Page.brm': mirrorParent, 'Child.brm': mirrorChild });
        try {
          let s0 = 1;
          for (const delta of clicks) {
            clearLog();
            s0 += delta;
            (globalThis as { pendingBind?: unknown }).pendingBind = [delta];
            document.querySelector('.go')!.dispatchEvent(new Event('click', { bubbles: true }));
            // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
            await vi.waitFor(
              () => {
                expect(document.querySelector('.v-m0')!.textContent).toBe(String(1 + s0 + s0 * 2));
              },
              { timeout: 5000 },
            );
            // The last run of the memo read the settled state.
            const last = readLog().findLast((entry) => entry.name === 'm0')!;
            expect(last.reads).toEqual([s0, s0 * 2]);
          }
        } finally {
          pages.stop();
          dropLog();
        }
      },
      { runs: pageRuns() },
    );
  }, 300_000);
});

function byName(left: { name: string }, right: { name: string }): number {
  return left.name.localeCompare(right.name);
}
