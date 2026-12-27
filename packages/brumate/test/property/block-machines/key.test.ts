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
 * The key is `k`, or `k % 2` on the second page. A signal drops an equal write itself, so only
 * a derived key gives `#key` an equal value to compare.
 *
 * Transitions: the body renders again on every change of the key (a new element, the old one
 * out of the document, the body's own state `n` back at 0), and never on an equal value
 * or on a change of `m`. The container holds exactly one body.
 * The start state is rendered by the server or by the browser (a first command).
 *
 * A resumed page does not have the key that the server rendered, so its first write of the key's
 * inputs renders the body again even when the key is equal. The `it.fails` below pins that. The
 * property of the derived key starts with a change of the key, after which the page has it.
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

/** The same page with a key that two values of `k` share. */
const derived = source.replace('#key (k)', '#key (k % 2)');

const commands = fc.array(
  fc.oneof(
    fc.record({ kind: fc.constant('set' as const), value: fc.integer({ min: 0, max: 2 }) }),
    fc.constant({ kind: 'bump' as const }),
    fc.constant({ kind: 'inc' as const }),
  ),
  { minLength: 1, maxLength: 12 },
);

const prepared: { page?: Prepared; derived?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('key', source);
  prepared.derived = prepare('key-derived', derived);
});
afterAll(() => {
  for (const page of [prepared.page, prepared.derived]) {
    if (page) {
      release(page);
    }
  }
});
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
      fc.record({ parity: fc.boolean(), start: fc.integer({ min: 0, max: 2 }), commands }),
      async (scenario) => {
        const page = scenario.parity ? prepared.derived! : prepared.page!;
        const keyOf = (value: number): number => (scenario.parity ? value % 2 : value);
        opened = await open(page, { start: scenario.start });
        let k = scenario.start;
        let m = 0;
        let n = 0;
        expect(actual()).toBe(`${k}:${m}:${n}`);
        const steps = [...(scenario.commands as Command[])];
        if (scenario.parity) {
          steps.unshift({ kind: 'set', value: (scenario.start + 1) % 2 });
        }
        for (const command of steps) {
          const before = bodies()[0]!;
          let fresh = false;
          if (command.kind === 'set') {
            fresh = keyOf(command.value) !== keyOf(k);
            k = command.value;
            if (fresh) {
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

  // Proposed fix node: key-resume-equal. `rekey` (`branches.ts`) has no key for a block that the
  // server rendered. Expected `0:0:1` to stay as `2:0:1`. Found `2:0:0`, a new body.
  it.fails('keeps the server body on a first write that leaves the key equal', async () => {
    opened = await open(prepared.derived!, { start: 0 });
    click('.inc');
    await settleTo(actual, '0:0:1');
    const before = bodies()[0]!;
    click('.s2');
    await settleTo(actual, '2:0:1');
    expect(bodies()[0]).toBe(before);
    expect(actual()).toBe('2:0:1');
  });
});
