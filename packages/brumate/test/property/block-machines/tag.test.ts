// @vitest-environment happy-dom
// oxlint-disable vitest/expect-expect -- The properties assert in `check`.
/**
 * Machine of dynamic tags, `<{tag}>` with an element tag and with a component tag (BLK-03).
 *
 * State: `tag` (`h2`, `h3` or `p`), `pick` (`a` or `b`, the component), `x` (a value that
 * the tag element reads), `n` (the state inside the component that is shown).
 *
 * | Command     | Model                                  | Element of the tag      | Component          |
 * | ----------- | -------------------------------------- | ----------------------- | ------------------ |
 * | `tag(t)`    | `tag = t`                              | new if `t` changed      | kept               |
 * | `pick(c)`   | `pick = c`                             | kept                    | new scope if `c` changed, `n = 0` |
 * | `bump`      | `x++`                                  | kept, its text updates  | kept               |
 * | `inc`       | `n++`                                  | kept                    | kept, its state `n` counts |
 *
 * Transitions: the tag element has the local name of `tag` and shows `x`. The component
 * of `pick` shows its own marker and `n`. A write that does not change the tag or the
 * component, also the first update after resume, keeps the element and the scope (the
 * state `n`). A changed tag or component renders again and the old nodes leave.
 * The start state is rendered by the server.
 *
 * A second page writes what the tag reads and leaves the tag equal, so the first update after
 * resume runs the block and has to keep what the server rendered.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { check, click, longTest, open, prepare, release, settleTo } from './harness.ts';
import type { Opened, Prepared } from './harness.ts';
import { idle } from '../support/idle.ts';

const source = `<script>
  import { $props, $signal } from 'brumate/signals';
  import A from './A.brm';
  import B from './B.brm';

  const { startTag, startPick } = $props<{ startTag: string; startPick: string }>();
  let tag = $signal(startTag);
  let pick = $signal(startPick);
  let x = $signal(0);
</script>

<button class="tag-h2" onClick=(() => (tag = 'h2'))>h2</button>
<button class="tag-h3" onClick=(() => (tag = 'h3'))>h3</button>
<button class="tag-p" onClick=(() => (tag = 'p'))>p</button>
<button class="pick-a" onClick=(() => (pick = 'a'))>a</button>
<button class="pick-b" onClick=(() => (pick = 'b'))>b</button>
<button class="bump" onClick=(() => x++)>Bump</button>
<main>
  <{tag} class="t">text {x}</>
  <{pick === 'a' ? A : B} />
</main>
`;

const component = (name: string): string => `<script>
  import { $signal } from 'brumate/signals';

  let n = $signal(0);
</script>

<span class="comp">${name}</span><button class="inc" onClick=(() => n++)>{n}</button>
`;

const derived = `<script>
  import { $signal } from 'brumate/signals';
  import A from './A.brm';
  import B from './B.brm';

  let level = $signal(0);
</script>

<button class="step" onClick=(() => (level += 2))>Step</button>
<button class="flip" onClick=(() => level++)>Flip</button>
<main>
  <{level % 2 ? 'h3' : 'h2'} class="t">text</>
  <{level % 2 ? B : A} />
</main>
`;

const tags = ['h2', 'h3', 'p'];

type Command =
  | { kind: 'tag'; value: string }
  | { kind: 'pick'; value: 'a' | 'b' }
  | { kind: 'bump' }
  | { kind: 'inc' };

const prepared: { page?: Prepared; derived?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  const components = { 'A.brm': component('A'), 'B.brm': component('B') };
  prepared.page = prepare('tag', source, components);
  prepared.derived = prepare('tag-derived', derived, components);
});
afterAll(() => {
  release(prepared.page!);
  release(prepared.derived!);
});
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

function tagElement(): Element | null {
  return document.querySelector('main > .t');
}

function compElement(): Element | null {
  return document.querySelector('main > .comp');
}

/** `<name>:<text>|<component>:<n>`, or what is missing. */
function actual(): string {
  const element = tagElement();
  const comp = compElement();
  const button = document.querySelector('main > .inc');
  return `${element?.localName}:${element?.textContent}|${comp?.textContent}:${button?.textContent}`;
}

const scenario = fc.record({
  startTag: fc.constantFrom(...tags),
  startPick: fc.constantFrom('a' as const, 'b' as const),
  commands: fc.array(
    fc.oneof(
      {
        weight: 2,
        arbitrary: fc.record({
          kind: fc.constant('tag' as const),
          value: fc.constantFrom(...tags),
        }),
      },
      {
        weight: 2,
        arbitrary: fc.record({
          kind: fc.constant('pick' as const),
          value: fc.constantFrom('a' as const, 'b' as const),
        }),
      },
      { weight: 2, arbitrary: fc.constant({ kind: 'bump' as const }) },
      { weight: 2, arbitrary: fc.constant({ kind: 'inc' as const }) },
    ),
    { minLength: 1, maxLength: 12 },
  ),
});

describe('dynamic tag machine', { timeout: longTest }, () => {
  it('keeps the element and the component scope on the same tag, and renders again on a new one', async () => {
    await assertProperty(scenario, async ({ startTag, startPick, commands }) => {
      opened = await open(prepared.page!, { startTag, startPick });
      let tag = startTag;
      let pick: string = startPick;
      let x = 0;
      let n = 0;
      const expected = (): string => `${tag}:text ${x}|${pick.toUpperCase()}:${n}`;
      expect(actual()).toBe(expected());
      for (const command of commands as Command[]) {
        const element = tagElement()!;
        const comp = compElement()!;
        let newTag = false;
        let newComp = false;
        if (command.kind === 'tag') {
          newTag = command.value !== tag;
          tag = command.value;
          click(`.tag-${command.value}`);
        } else if (command.kind === 'pick') {
          newComp = command.value !== pick;
          pick = command.value;
          if (newComp) {
            n = 0;
          }
          click(`.pick-${command.value}`);
        } else if (command.kind === 'bump') {
          x++;
          click('.bump');
        } else {
          n++;
          click('.inc');
        }
        // oxlint-disable-next-line no-await-in-loop
        await settleTo(actual, expected());
        check(actual() === expected(), `${actual()} is not ${expected()} after ${command.kind}`);
        check((tagElement() !== element) === newTag, `tag element: new is not ${newTag}`);
        check((compElement() !== comp) === newComp, `component: new is not ${newComp}`);
        check(newTag === !element.isConnected, 'the old tag element is still in the page');
        check(newComp === !comp.isConnected, 'the old component is still in the page');
      }
    });
  });

  it('keeps the element and the component while what they read changes and they do not', async () => {
    await assertProperty(
      fc.array(fc.constantFrom('step', 'flip', 'inc'), { minLength: 1, maxLength: 8 }),
      async (commands) => {
        opened = await open(prepared.derived!, {});
        let odd = false;
        let n = 0;
        for (const command of commands) {
          const element = tagElement()!;
          const comp = compElement()!;
          if (command === 'flip') {
            odd = !odd;
            n = 0;
          } else if (command === 'inc') {
            n++;
          }
          click(`.${command}`);
          const expected = `${odd ? 'h3' : 'h2'}:text|${odd ? 'B' : 'A'}:${n}`;
          // oxlint-disable-next-line no-await-in-loop
          await settleTo(actual, expected);
          // oxlint-disable-next-line no-await-in-loop
          await idle();
          check(actual() === expected, `${actual()} is not ${expected} after ${command}`);
          check(
            (tagElement() !== element) === (command === 'flip'),
            `tag element after ${command}`,
          );
          check((compElement() !== comp) === (command === 'flip'), `component after ${command}`);
        }
      },
    );
  });
});
