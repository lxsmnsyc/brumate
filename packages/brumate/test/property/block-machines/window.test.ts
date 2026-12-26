// @vitest-environment happy-dom
/**
 * Machine of a windowed `#for` (BLK-11).
 *
 * The page has rows 30 pixels tall in a box of 120 pixels, which a mock of the layout scrolls,
 * as happy-dom has none. Each row has a counter, in a scope of its own.
 *
 * | Command  | Effect on the model                                                        |
 * | -------- | -------------------------------------------------------------------------- |
 * | `scroll` | the box scrolls, and the rows in view change                               |
 * | `count`  | the counter of a row in view goes up                                       |
 * | `remove` | a row leaves the list, in view or not: its scope goes                      |
 * | `add`    | the last removed row comes back at the front, with its counter at 0        |
 *
 * Checks after each command: the page holds the rows in view and 3 on each side, with their
 * counters, and the runtime holds one scope for the page and one for each row of the list that
 * has rendered. A row that only left the view keeps its scope and its counter.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { click, longTest, open, prepare, release, settleTo } from './harness.ts';
import type { Opened, Prepared } from './harness.ts';

const source = `<script>
  import { $signal } from 'brumate/signals';

  let rows = $signal(Array.from({ length: 20 }, (_, index) => index));
  let removed = $signal<number[]>([]);
</script>

<input class="in" aria-label="Row">
<button class="remove" onClick=(() => {
  const id = Number(document.querySelector<HTMLInputElement>('.in')!.value);
  rows = rows.filter((row) => row !== id);
  removed = [...removed, id];
})>Remove</button>
<button class="add" onClick=(() => {
  rows = [removed.at(-1)!, ...rows];
  removed = removed.slice(0, -1);
})>Add</button>
<div class="scroll" style="height: 120px; overflow: auto">
  <ul>
    #for (row of rows by row) window(30, 6) {
      <script>
        let clicks = $signal(0);
      </script>
      <li class="row"><button class=(\`pick-\${row}\`) onClick=(() => clicks++)>{row}:{clicks}</button></li>
    }
  </ul>
</div>
`;

const scroll = { top: 0 };

/** Lays out the box and the spacers, as a browser would, with rows 30 pixels tall. */
function mockLayout(): void {
  function box(top: number, height: number): DOMRect {
    return {
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 0,
      width: 0,
      x: 0,
      y: top,
    } as DOMRect;
  }
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const place = this.getAttribute('data-window');
    if (!place) {
      return box(0, this.classList.contains('scroll') ? 120 : 0);
    }
    const before = this.parentElement!.querySelector<HTMLElement>('[data-window=before]')!;
    const above = parseFloat(before.style.height) || 0;
    return place === 'before'
      ? box(-scroll.top, above)
      : box(-scroll.top + above + this.parentElement!.querySelectorAll('.row').length * 30, 0);
  });
  for (const [name, size] of [
    ['clientHeight', 120],
    ['scrollHeight', 600],
  ] as const) {
    vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(function (this: Element) {
      return this.classList.contains('scroll') ? size : 0;
    });
  }
}

type Command =
  | { kind: 'scroll'; to: number }
  | { kind: 'count'; pick: number }
  | { kind: 'remove'; pick: number }
  | { kind: 'add' };

const commands = fc.array(
  fc.oneof(
    fc.record({ kind: fc.constant('scroll' as const), to: fc.constantFrom(0, 8, 14) }),
    fc.record({ kind: fc.constant('count' as const), pick: fc.nat({ max: 9 }) }),
    fc.record({ kind: fc.constant('remove' as const), pick: fc.nat({ max: 19 }) }),
    fc.constant({ kind: 'add' as const }),
  ),
  { minLength: 1, maxLength: 10 },
);

const prepared: { page?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('window', source);
});
afterAll(() => prepared.page && release(prepared.page));
afterEach(() => {
  opened?.stop();
  opened = undefined;
  vi.restoreAllMocks();
});

function actual(): string {
  return [...document.querySelectorAll('.row')].map((row) => row.textContent!.trim()).join();
}

describe('windowed #for machine', { timeout: longTest }, () => {
  it('keeps the rows that leave the view, and destroys those that leave the list', async () => {
    await assertProperty(
      commands,
      async (steps) => {
        opened?.stop();
        vi.restoreAllMocks();
        scroll.top = 0;
        mockLayout();
        opened = await open(prepared.page!, {});
        const { scopes } = await import('../../../src/runtime/client/state.ts');
        const rows = Array.from({ length: 20 }, (_, index) => index);
        const removed: number[] = [];
        const counts = new Map<number, number>();
        /** The rows that have a scope. */
        const made = new Set<number>();
        function inView(): number[] {
          const first = scroll.top / 30;
          const from = Math.min(rows.length, Math.max(0, first - 3));
          return rows.slice(from, Math.min(rows.length, first + 4 + 3));
        }
        async function check(): Promise<void> {
          const shown = inView();
          for (const row of shown) {
            made.add(row);
          }
          const expected = shown.map((row) => `${row}:${counts.get(row) ?? 0}`).join();
          await settleTo(actual, expected);
          expect(actual()).toBe(expected);
          expect(scopes.size).toBe(1 + made.size);
        }
        await check();
        for (const command of steps as Command[]) {
          if (command.kind === 'scroll') {
            scroll.top = command.to * 30;
            document.querySelector('.scroll')!.dispatchEvent(new Event('scroll'));
          } else if (command.kind === 'count') {
            const shown = inView();
            if (shown.length === 0) {
              continue;
            }
            const row = shown[command.pick % shown.length]!;
            counts.set(row, (counts.get(row) ?? 0) + 1);
            click(`.pick-${row}`);
          } else if (command.kind === 'remove') {
            if (rows.length === 0) {
              continue;
            }
            const [row] = rows.splice(command.pick % rows.length, 1);
            removed.push(row!);
            counts.delete(row!);
            made.delete(row!);
            document.querySelector<HTMLInputElement>('.in')!.value = String(row);
            click('.remove');
          } else {
            if (removed.length === 0) {
              continue;
            }
            rows.unshift(removed.pop()!);
            click('.add');
          }
          // oxlint-disable-next-line no-await-in-loop -- Each command follows the one before.
          await check();
        }
      },
      { runs: 50 },
    );
  });
});
