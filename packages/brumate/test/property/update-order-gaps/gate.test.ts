// @vitest-environment happy-dom
// oxlint-disable vitest/no-conditional-expect, vitest/expect-expect -- The properties assert in helper functions.
/**
 * `$gate` (ORD-19). Invariant: the memo takes a new value only when the guard says yes, its
 * readers run only when the value changed, the first value passes, and the first value after
 * a held error passes whatever the guard says (decisions.md, memo-guard).
 */
import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { clearLog, dropLog, loadPages, pageRuns, readLog } from '../update-order/support.ts';

interface Guard {
  source: string;
  test: (prev: number, next: number) => boolean;
}

const guards: Guard[] = [
  { source: 'next > prev', test: (prev, next) => next > prev },
  { source: 'next % 2 === 0', test: (_prev, next) => next % 2 === 0 },
  { source: 'Math.abs(next - prev) >= 2', test: (prev, next) => Math.abs(next - prev) >= 2 },
  { source: '!Object.is(prev, next)', test: (prev, next) => !Object.is(prev, next) },
  { source: 'false', test: () => false },
];

/** The value that makes the gated expression throw. */
const bad = 9;

function pause(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

function buttons(values: number[]): string {
  return [...new Set(values)]
    .map((value) => `<button class="set-${value}" onClick=(() => (n = ${value}))>Set</button>`)
    .join('\n');
}

/** A page with a gate, a reader memo, an effect and text: no value throws. */
function printPlain(guard: Guard, start: number): string {
  return `<script>
  import { $effect, $gate, $memo, $signal } from 'brumate/signals';
  import { run, tick } from './ticks.ts';

  let n = $signal(${start});
  const g = $gate(n, (prev, next) => ${guard.source});
  const r = $memo(tick('r', 0, [g]));
  $effect(() => {
    run('e', [g]);
  });
</script>

${buttons([0, 1, 2, 3, 4, 5, 6])}
<p class="n">{n}</p>
<p class="g">{g}</p>
<p class="r">{r}</p>
`;
}

/** A page where a handler reads the gate and its reader, so a held error shows. */
function printHeld(guard: Guard, start: number): string {
  return `<script>
  import { $gate, $memo, $signal } from 'brumate/signals';
  import { tick } from './ticks.ts';

  function fail(): number {
    throw new Error('bad');
  }

  let n = $signal(${start});
  const g = $gate(n === ${bad} ? fail() : n, (prev, next) => ${guard.source});
  const r = $memo(tick('r', 0, [g]));

  function look(read: () => number): number | string {
    try {
      return read();
    } catch {
      return 'err';
    }
  }

  function read() {
    (globalThis as any).gateSeen = [look(() => g), look(() => r)];
  }
</script>

${buttons([0, 1, 2, 3, 4, 5, 6, bad])}
<button class="read" onClick=read>Read</button>
<p class="n">{n}</p>
`;
}

/** What the gate holds: a number, or `err` after a throw. */
type Held = number | 'err';

/** The model: the value of the gate after a write of the state. */
function step(guard: Guard, held: Held, written: number): Held {
  if (written === bad) {
    return 'err';
  }
  // The first value after a held error passes without the guard.
  if (held === 'err' || guard.test(held, written)) {
    return written;
  }
  return held;
}

const arbitrarySetup = fc.record({
  guard: fc.constantFrom(...guards),
  start: fc.integer({ min: 0, max: 6 }),
});

describe('$gate', () => {
  // The value changes only through the guard. A reader memo and an effect run once per change,
  // and not when the guard keeps the old value or the new value equals the old one.
  it('takes a value only when the guard says yes, and runs readers only on a change', async () => {
    await assertProperty(
      fc.record({
        setup: arbitrarySetup,
        writes: fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 8 }),
      }),
      async ({ setup: { guard, start }, writes }) => {
        const page = await loadPages({ 'Page.brm': printPlain(guard, start) });
        try {
          // The server has no history, so it renders the first value.
          expect(document.querySelector('.g')!.textContent).toBe(String(start));
          expect(document.querySelector('.r')!.textContent).toBe(String(start));
          let held = start;
          for (const written of writes) {
            clearLog();
            const next = step(guard, held, written) as number;
            document.querySelector<HTMLElement>(`.set-${written}`)!.click();
            // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
            await vi.waitFor(
              () => {
                expect(document.querySelector('.n')!.textContent).toBe(String(written));
                expect(document.querySelector('.g')!.textContent).toBe(String(next));
                expect(document.querySelector('.r')!.textContent).toBe(String(next));
              },
              { timeout: 5000 },
            );
            // oxlint-disable-next-line no-await-in-loop -- A pass that the page does not show ends.
            await pause(15);
            // Readers run once when the value changed, and not at all when it did not.
            const log = readLog().map((entry) => `${entry.kind}:${entry.name}:${entry.reads}`);
            expect(log.toSorted()).toEqual(
              next === held ? [] : [`memo:r:${next}`, `run:e:${next}`].toSorted(),
            );
            held = next;
          }
        } finally {
          page.stop();
          dropLog();
        }
      },
      { runs: Math.min(pageRuns(), 100) },
    );
  }, 300_000);

  // A throw in the value is held: the gate and its reader throw when read, the other code runs.
  // The first value after the error passes, though the guard would say no.
  it('holds an error and lets the first value after it pass the guard', async () => {
    await assertProperty(
      fc.record({
        setup: arbitrarySetup,
        writes: fc.array(fc.constantFrom(0, 1, 2, 3, 4, 5, 6, bad, bad), {
          minLength: 1,
          maxLength: 10,
        }),
      }),
      async ({ setup: { guard, start }, writes }) => {
        const page = await loadPages({ 'Page.brm': printHeld(guard, start) });
        try {
          let held: Held = start;
          for (const written of writes) {
            clearLog();
            const next = step(guard, held, written);
            document.querySelector<HTMLElement>(`.set-${written}`)!.click();
            // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
            await vi.waitFor(
              () => expect(document.querySelector('.n')!.textContent).toBe(String(written)),
              { timeout: 5000 },
            );
            // oxlint-disable-next-line no-await-in-loop -- A pass that the page does not show ends.
            await pause(15);
            // The reader memo ran once, with the new value, when the value changed to a number.
            const log = readLog().map((entry) => `${entry.name}:${entry.reads}`);
            expect(log).toEqual(next === 'err' || next === held ? [] : [`r:${next}`]);
            document.querySelector<HTMLElement>('.read')!.click();
            // oxlint-disable-next-line no-await-in-loop -- The handler runs after its code loads.
            await vi.waitFor(
              () => expect((globalThis as { gateSeen?: unknown }).gateSeen).toEqual([next, next]),
              { timeout: 5000 },
            );
            delete (globalThis as { gateSeen?: unknown }).gateSeen;
            held = next;
          }
        } finally {
          page.stop();
          dropLog();
          delete (globalThis as { gateSeen?: unknown }).gateSeen;
        }
      },
      { runs: Math.min(pageRuns(), 100) },
    );
  }, 300_000);
});
