// @vitest-environment happy-dom
/**
 * Machine of `#key` (BLK-02).
 *
 * State: the key value `k`, the other value `m` that the body reads, and the element of
 * the body.
 *
 * | Command  | Effect on the model                                   | Body element        |
 * | -------- | ----------------------------------------------------- | ------------------- |
 * | `set(v)` | `k = v`                                               | new if `v !== k`, else the same |
 * | `bump`   | `m = m + 1`                                           | the same, text updates |
 *
 * Transitions: the body renders again on every change of `k` (a new element, the old one
 * out of the document, the body's own state `n` back at 0), and never on an equal value
 * or on a change of `m`. The container holds exactly one body.
 * The start state is rendered by the server or by the browser (a first command).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { check, click, longTest, open, prepare, release, settleTo } from './harness.ts';
import type { Opened, Prepared } from './harness.ts';

const source = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { start } = $props<{ start: number }>();
  let k = $signal(start);
  let m = $signal(0);
</script>

<button class="s0" onClick=(() => (k = 0))>0</button>
<button class="s1" onClick=(() => (k = 1))>1</button>
<button class="s2" onClick=(() => (k = 2))>2</button>
<button class="bump" onClick=(() => m++)>Bump</button>
<main>
  #key (k) {
    <script>
      let n = $signal(0);
    </script>
    <p class="body">{k}:{m}:{n}</p>
    <button class="inc" onClick=(() => n++)>Inc</button>
  }
</main>
`;

type Command = { kind: 'set'; value: number } | { kind: 'bump' } | { kind: 'inc' };

const commands = fc.array(
  fc.oneof(
    fc.record({ kind: fc.constant('set' as const), value: fc.integer({ min: 0, max: 2 }) }),
    fc.constant({ kind: 'bump' as const }),
    fc.constant({ kind: 'inc' as const }),
  ),
  { minLength: 1, maxLength: 12 },
);

const prepared: { page?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('key', source);
});
afterAll(() => prepared.page && release(prepared.page));
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

function bodies(): Element[] {
  return [...document.querySelectorAll('main > .body')];
}

function actual(): string {
  return bodies()
    .map((body) => body.textContent!)
    .join();
}

describe('#key machine', { timeout: longTest }, () => {
  it('renders the body again for a new value only, and keeps it for an equal one', async () => {
    await assertProperty(
      fc.record({ start: fc.integer({ min: 0, max: 2 }), commands }),
      async (scenario) => {
        opened = await open(prepared.page!, { start: scenario.start });
        let k = scenario.start;
        let m = 0;
        let n = 0;
        expect(actual()).toBe(`${k}:${m}:${n}`);
        for (const command of scenario.commands as Command[]) {
          const before = bodies()[0]!;
          let fresh = false;
          if (command.kind === 'set') {
            fresh = command.value !== k;
            if (fresh) {
              k = command.value;
              n = 0;
            }
            click(`.s${command.value}`);
          } else if (command.kind === 'bump') {
            m++;
            click('.bump');
          } else {
            n++;
            click('.inc');
          }
          // oxlint-disable-next-line no-await-in-loop
          await settleTo(actual, `${k}:${m}:${n}`);
          expect(bodies().length).toBe(1);
          expect(actual()).toBe(`${k}:${m}:${n}`);
          const after = bodies()[0]!;
          check(fresh === (after !== before), `the body rendered again: ${!fresh}`);
          check(!fresh || !before.isConnected, 'the old body is still in the document');
        }
      },
    );
  });
});
