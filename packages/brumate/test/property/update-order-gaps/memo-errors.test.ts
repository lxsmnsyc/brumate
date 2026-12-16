// @vitest-environment happy-dom
// oxlint-disable vitest/no-conditional-expect, vitest/expect-expect -- The properties assert in helper functions.
/**
 * Errors and loading values in memos during a pass (ORD-20).
 *
 * Invariants (decisions.md, memo errors held as values, async memos):
 * - A memo that throws holds the error as its value, and the memos and handlers that read it
 *   throw it too. Code that does not read it runs as usual, once per pass.
 * - A memo that computes again without a throw holds its value again.
 * - A memo that reads a loading value keeps its old value and is pending. It computes once
 *   when the latest load arrives, and not for a load that is no longer the latest.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { clearLog, dropLog, loadPages, pageRuns, readLog } from '../update-order/support.ts';
import { gate, longTest, open, prepare, release, settleTo } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';

const bad = 9;

function pause(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/**
 * `a` throws for the bad value, `b` reads `a`, `c` reads the state only, `d` reads `c` and
 * catches nothing. A handler reads each of them with a try and a catch.
 */
const heldPage = `<script>
  import { $memo, $signal } from 'brumate/signals';
  import { tick } from './ticks.ts';

  function fail(): number {
    throw new Error('bad');
  }

  let n = $signal(0);
  const a = $memo(n === ${bad} ? fail() : tick('a', 0, [n]));
  const b = $memo(tick('b', 1, [a]));
  const c = $memo(tick('c', 2, [n]));
  const d = $memo(tick('d', 3, [c]));

  function look(read: () => number): number | string {
    try {
      return read();
    } catch (error) {
      return 'err:' + (error as Error).message;
    }
  }

  function read() {
    (globalThis as any).heldSeen = [look(() => a), look(() => b), look(() => c), look(() => d)];
  }
</script>

${[0, 1, 2, 3, 4, bad].map((value) => `<button class="set-${value}" onClick=(() => (n = ${value}))>Set</button>`).join('\n')}
<button class="read" onClick=read>Read</button>
<p class="n">{n}</p>
`;

/** The values that the memos give for a state, or the error that they throw. */
function heldValues(n: number): Array<number | string> {
  const c = n + 2;
  const d = c + 3;
  if (n === bad) {
    return ['err:bad', 'err:bad', c, d];
  }
  const a = n;
  return [a, a + 1, c, d];
}

describe('errors of memos in a pass', () => {
  // A throw is a value. Its readers throw it, the memos that do not read it compute once, and a
  // later value without a throw replaces it, so the readers compute again.
  it('holds a throw as the value, and computes the readers again when it clears', async () => {
    await assertProperty(
      fc.record({
        start: fc.integer({ min: 0, max: 4 }),
        writes: fc.array(fc.constantFrom(0, 1, 2, 3, 4, bad, bad), {
          minLength: 1,
          maxLength: 10,
        }),
      }),
      async ({ start, writes }) => {
        const page = await loadPages({
          'Page.brm': heldPage.replace('$signal(0)', `$signal(${start})`),
        });
        try {
          let current = start;
          for (const written of writes) {
            clearLog();
            document.querySelector<HTMLElement>(`.set-${written}`)!.click();
            // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
            await vi.waitFor(
              () => expect(document.querySelector('.n')!.textContent).toBe(String(written)),
              { timeout: 5000 },
            );
            // oxlint-disable-next-line no-await-in-loop -- A pass that the page does not show ends.
            await pause(15);
            const changed = written !== current;
            const log = readLog().map((entry) => `${entry.name}:${entry.reads}`);
            const [a, b, c, d] = heldValues(written);
            // Each memo that can compute runs once when the state changed, and never for the
            // memo that reads a held error. `c` and `d` do not read `a`, so a throw of `a` is no
            // reason for them to skip. A write of the same value changes nothing.
            const expected: string[] = [];
            if (changed) {
              if (written !== bad) {
                expected.push(`a:${written}`, `b:${a}`);
              }
              expected.push(`c:${written}`, `d:${c}`);
            }
            expect(log.toSorted()).toEqual(expected.toSorted());
            document.querySelector<HTMLElement>('.read')!.click();
            // oxlint-disable-next-line no-await-in-loop -- The handler runs after its code loads.
            await vi.waitFor(
              () => expect((globalThis as { heldSeen?: unknown }).heldSeen).toEqual([a, b, c, d]),
              { timeout: 5000 },
            );
            delete (globalThis as { heldSeen?: unknown }).heldSeen;
            current = written;
          }
        } finally {
          page.stop();
          dropLog();
          delete (globalThis as { heldSeen?: unknown }).heldSeen;
        }
      },
      { runs: Math.min(pageRuns(), 100) },
    );
  }, 300_000);
});

/**
 * A memo over a memo that loads. `user` loads with the id, `label` reads it. The tally records
 * each compute of `label`. The server renders the first load at once.
 */
const loadingPage = `<script>
  import { $isPending, $memo, $props, $signal } from 'brumate/signals';
  import { load } from './gate.ts';

  const { start } = $props<{ start: number }>();
  let id = $signal(start);
  const user = $memo(load(id));
  const label = $memo(tally(user.name.toUpperCase()));

  function tally(value: string): string {
    ((globalThis as any).labelRuns ??= []).push(value);
    return value;
  }
</script>

<button class="next" onClick=(() => id++)>Next</button>
<p class="label">{label}</p>
<p class="state">{$isPending(label) ? 'pending' : 'ready'}</p>
`;

type Command = { kind: 'next' } | { kind: 'settle'; pick: number };

interface Load {
  id: number;
  settled: boolean;
}

/** The model: the loads in start order, and what the label shows. */
class Model {
  id: number;
  label: string;
  loads: Load[] = [];
  /** The computes of `label` that the page should have made since the server render. */
  runs: string[] = [];

  constructor(start: number) {
    this.id = start;
    this.label = `V${start}`;
  }

  pending(): boolean {
    const latest = this.loads.at(-1);
    return latest !== undefined && !latest.settled;
  }

  /** Applies a command. Returns the load that a `settle` resolved. */
  apply(command: Command): Load | undefined {
    if (command.kind === 'next') {
      this.id++;
      this.loads.push({ id: this.id, settled: false });
      return undefined;
    }
    const waiting = this.loads.filter((load) => !load.settled);
    if (waiting.length === 0) {
      return undefined;
    }
    const load = waiting[command.pick % waiting.length]!;
    load.settled = true;
    // Only the latest load is written. A load that is not the latest changes nothing.
    if (load === this.loads.at(-1)) {
      this.label = `V${load.id}`;
      this.runs.push(this.label);
    }
    return load;
  }
}

function shownLabel(): string {
  return `${document.querySelector('.label')?.textContent}:${document.querySelector('.state')?.textContent}`;
}

describe('a memo that reads a loading value', () => {
  const prepared: { page?: Prepared } = {};
  let opened: Opened | undefined;

  beforeAll(() => {
    prepared.page = prepare('memo-errors', loadingPage);
  });
  afterEach(() => {
    opened?.stop();
    opened = undefined;
    delete (globalThis as { labelRuns?: string[] }).labelRuns;
  });
  afterAll(() => {
    release(prepared.page!);
  });

  it(
    'keeps its value while pending and computes once when the latest load arrives',
    async () => {
      await assertProperty(
        fc.record({
          start: fc.integer({ min: 1, max: 3 }),
          commands: fc.array(
            fc.oneof(
              fc.constant<Command>({ kind: 'next' }),
              fc.record({ kind: fc.constant<'settle'>('settle'), pick: fc.nat(4) }),
            ),
            { minLength: 1, maxLength: 12 },
          ),
        }),
        async ({ start, commands }) => {
          delete (globalThis as { labelRuns?: string[] }).labelRuns;
          opened = await open(prepared.page!, { start });
          // The server computes the label once. The page counts the computes of the browser.
          await pause(20);
          delete (globalThis as { labelRuns?: string[] }).labelRuns;
          const model = new Model(start);
          let offset = 0;
          for (const command of commands) {
            const before = model.label;
            const arrivals = model.runs.length;
            const settled = model.apply(command);
            if (command.kind === 'next') {
              document.querySelector<HTMLElement>('.next')!.click();
            } else if (settled !== undefined) {
              // The gate holds the browser loads in start order, as the model does.
              const target = gate().loads[model.loads.indexOf(settled)]!;
              target.done({ name: `v${target.id}` });
            }
            // The label keeps its value while a newer load is out.
            const expected = `${model.label}:${model.pending() ? 'pending' : 'ready'}`;
            // oxlint-disable-next-line no-await-in-loop -- Each command waits for the one before.
            await settleTo(shownLabel, expected);
            expect(shownLabel()).toBe(expected);
            // The label computes once when the latest load arrives, with the new value. A load that
            // is not the latest changes nothing. Starting a load may compute it once more with the
            // value it already holds, which changes nothing either.
            const log = (globalThis as { labelRuns?: string[] }).labelRuns ?? [];
            const entries = log.slice(offset);
            offset = log.length;
            if (model.runs.length > arrivals) {
              expect(entries).toEqual([model.label]);
            } else if (command.kind === 'next') {
              expect(entries.length === 0 || (entries.length === 1 && entries[0] === before)).toBe(
                true,
              );
            } else {
              expect(entries).toEqual([]);
            }
          }
        },
        { runs: Math.min(pageRuns(), 100) },
      );
    },
    longTest,
  );
});
