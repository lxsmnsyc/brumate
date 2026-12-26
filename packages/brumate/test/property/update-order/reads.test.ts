// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { idle } from '../support/idle.ts';
import { assertProperty } from '../support/run.ts';
import { clearLog, dropLog, loadPages, pageRuns, readLog } from './support.ts';

const page = `<script>
  import { $memo, $signal } from 'brumate/signals';
  import { tick } from './ticks.ts';

  let s0 = $signal(0);
  let s1 = $signal(0);
  const m0 = $memo(tick('m0', 1, [s0, s1]));
  const m1 = $memo(tick('m1', 2, [s1]));

  function go() {
    const input = (globalThis as any).pendingWrites as number[];
    s0 = input[0];
    const first = m0;
    s1 = input[1];
    const second = m0;
    const third = m1;
    s0 = input[2];
    const fourth = m0;
    (globalThis as any).handlerSeen = [first, second, third, fourth];
  }
</script>

<button class="go" onClick=go>Go</button>
<p class="v-m0">{m0}</p>
<p class="v-m1">{m1}</p>
`;

describe('reads inside a batch', () => {
  // A handler that writes, reads a memo, writes again and reads again sees every write made so
  // far on each read, and the page ends with the values of a from-scratch evaluation.
  it('shows a read of a memo every write made before it', async () => {
    await assertProperty(
      fc.tuple(
        fc.integer({ min: 1, max: 9 }),
        fc.integer({ min: 1, max: 9 }),
        fc.integer({ min: 1, max: 9 }),
      ),
      async ([a, b, c]) => {
        const pages = await loadPages({ 'Page.brm': page });
        try {
          clearLog();
          (globalThis as { pendingWrites?: unknown }).pendingWrites = [a, b, c];
          document.querySelector('.go')!.dispatchEvent(new Event('click', { bubbles: true }));
          await vi.waitFor(
            () => {
              expect(document.querySelector('.v-m0')!.textContent).toBe(String(1 + c + b));
            },
            { timeout: 5000 },
          );
          // A pass that the page does not show ends.
          await idle();
          const seen = (globalThis as { handlerSeen?: number[] }).handlerSeen;
          expect(seen).toEqual([1 + a + 0, 1 + a + b, 2 + b, 1 + c + b]);
          expect(document.querySelector('.v-m1')!.textContent).toBe(String(2 + b));
          // Every run of a memo read a state that the handler had made at that point.
          const snapshots = [
            [a, 0],
            [a, b],
            [c, b],
          ];
          for (const entry of readLog().filter(
            (item) => item.kind === 'memo' && item.name === 'm0',
          )) {
            expect(
              snapshots.some((pair) => pair[0] === entry.reads[0] && pair[1] === entry.reads[1]),
            ).toBe(true);
          }
          // The last run of each memo read the settled state.
          const last = readLog().findLast((item) => item.name === 'm0')!;
          expect(last.reads).toEqual([c, b]);
        } finally {
          pages.stop();
          dropLog();
        }
      },
      { runs: pageRuns() },
    );
  }, 300_000);
});
