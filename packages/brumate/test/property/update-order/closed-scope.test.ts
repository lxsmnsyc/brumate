// @vitest-environment happy-dom
/**
 * Updates that a pass must not run (ORD-11).
 *
 * The first page holds a memo and a binding in an `#if` inside another. A click writes the
 * value that both read, and can close or open either block in the same pass. The second page
 * holds bindings that write what they read, so a pass runs past its limit of rounds.
 *
 * Checks: the memo and the binding run only for a block that is open after the click, and a
 * pass that failed runs no further update, so it reports one error. The next click has its own
 * pass.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { idle } from '../support/idle.ts';
import { loadPage } from '../support/page.ts';
import type { Page } from '../support/page.ts';
import { assertProperty } from '../support/run.ts';

const nested = `<script>
  import { $memo, $signal } from 'brumate/signals';

  let v = $signal(0);
  let outer = $signal(true);
  let inner = $signal(true);

  function note(name: string, value: number): number {
    ((globalThis as { updateRuns?: string[] }).updateRuns ??= []).push(name + value);
    return value;
  }
</script>

<button class="keep" onClick=(() => v++)>Keep</button>
<button class="outer" onClick=(() => { v++; outer = !outer; })>Outer</button>
<button class="inner" onClick=(() => { v++; inner = !inner; })>Inner</button>
#if (outer) {
  #if (inner) {
    <script>
      const doubled = $memo(note('memo', v));
    </script>
    <p class="memo">{doubled}</p>
    <p class="binding">{note('binding', v)}</p>
  }
}
`;

/** `count` bindings of one scope, each of which writes the value that all of them read. */
function loops(count: number): string {
  const calls = [];
  for (let index = 0; index < count; index++) {
    calls.push(`<p>{spin(v)}</p>`);
  }
  return `<script>
  import { $signal } from 'brumate/signals';

  let v = $signal(0);

  function spin(value: number): number {
    if (value > 0) {
      v = value + 1;
    }
    return value;
  }
</script>

<button class="go" onClick=(() => (v = 1))>Go</button>
${calls.join('\n')}
`;
}

let page: Page | undefined;
const errors: string[] = [];

function onError(event: Event): void {
  errors.push(String((event as CustomEvent<{ error: unknown }>).detail.error));
}

beforeAll(() => window.addEventListener('brumate:error', onError));
afterAll(() => window.removeEventListener('brumate:error', onError));
afterEach(() => {
  page?.stop();
  page = undefined;
  errors.length = 0;
});

function runs(): string[] {
  return (globalThis as { updateRuns?: string[] }).updateRuns ?? [];
}

async function click(name: string): Promise<void> {
  document.querySelector<HTMLElement>(`.${name}`)!.click();
  await idle();
}

describe('updates that a pass does not run', () => {
  it('skips the memo and the binding of a block that the same pass closes', async () => {
    const commands = fc.array(fc.constantFrom('keep', 'outer', 'inner'), {
      minLength: 1,
      maxLength: 6,
    });
    await assertProperty(
      commands,
      async (steps) => {
        // A case that failed left its page.
        page?.stop();
        page = await loadPage(nested);
        const open = { outer: true, inner: true };
        let v = 0;
        for (const step of steps) {
          v++;
          if (step !== 'keep') {
            open[step] = !open[step];
          }
          (globalThis as { updateRuns?: string[] }).updateRuns = [];
          // oxlint-disable-next-line no-await-in-loop
          await click(step);
          const shown = open.outer && open.inner;
          expect(runs().toSorted()).toEqual(shown ? [`binding${v}`, `memo${v}`] : []);
        }
      },
      { runs: 40 },
    );
  });

  it('runs no further update after the one that ran past the limit of rounds', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const count of [2, 3]) {
      // oxlint-disable-next-line no-await-in-loop -- One page at a time.
      page = await loadPage(loops(count));
      for (const passes of [1, 2]) {
        // oxlint-disable-next-line no-await-in-loop
        await click('go');
        expect(errors).toHaveLength(passes);
        expect(errors.at(-1)).toContain('BRM187');
      }
      page.stop();
      errors.length = 0;
    }
    log.mockRestore();
  });
});
