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
 * A resumed page takes the key that the server rendered from the page state.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { idle } from '../support/idle.ts';
import { assertProperty } from '../support/run.ts';
import { check, click, longTest, open, pause, prepare, release, settleTo } from './harness.ts';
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

/**
 * One `#key` for each kind of key value. `same` writes the inputs of every key and leaves each
 * key equal, and `other` changes each key.
 */
const kinds = `<script>
  import { $memo, $props, $signal } from 'brumate/signals';
  import Row from './Row.brm';

  const { base } = $props<{ base: number }>();
  const shared = { id: 1 };
  let k = $signal(0);
  let j = $signal(0);
  let first = $signal(shared);
  let second = $signal(shared);
  let rows = $signal([1]);
  let box = $signal({ inner: { a: 1 } });
  const parity = $memo(k % 2);
</script>

<button class="same" onClick=(() => { k += 2; j += 2; second = first; first = second; box = { inner: box.inner }; })>s</button>
<button class="twice" onClick=(() => { k++; k--; })>t</button>
<button class="other" onClick=(() => { k++; second = { id: 2 }; box = { inner: { a: 1 } }; })>o</button>
<main>
  #key (parity) { <p id="memo">{k}</p> }
  #key (base + (k % 2) + (j % 2)) { <p id="several">{k}</p> }
  #key (k % 2 === 0 ? NaN : 1) { <p id="nan">{k}</p> }
  #key (k % 2 === 0 ? undefined : 1) { <p id="undefined">{k}</p> }
  #key (k % 2 === 0 ? null : 1) { <p id="null">{k}</p> }
  #key (k % 4 === 1 ? second : first) { <p id="object">{k}</p> }
  #key (box.inner) { <p id="nested">{k}{box.inner.a > 1 ? 'x' : ''}</p> }
  #for (row of rows by row) {
    #key (row + (k % 2)) { <p id="row">{k}</p> }
  }
  <Row value=k />
</main>
`;

const row = `<script>
  import { $props } from 'brumate/signals';

  const { value } = $props<{ value: number }>();
</script>

#key (value % 2) { <p id="component">{value}</p> }
`;

const names = [
  'memo',
  'several',
  'nan',
  'undefined',
  'null',
  'object',
  'nested',
  'row',
  'component',
];

function elements(ids: string[] = names): Element[] {
  const result: Element[] = [];
  for (const name of ids) {
    result.push(document.querySelector(`#${name}`)!);
  }
  return result;
}

/** The text of each body of the page of kinds. */
function texts(ids?: string[]): string {
  const result: string[] = [];
  for (const element of elements(ids)) {
    result.push(element?.textContent ?? '');
  }
  return result.join();
}

/** The names of the bodies whose element is not the one of `before`. */
function findRenewed(before: Element[], ids: string[] = names): string[] {
  const after = elements(ids);
  const result: string[] = [];
  for (const [index, name] of ids.entries()) {
    if (after[index] !== before[index]) {
      result.push(name);
    }
  }
  return result;
}

const commands = fc.array(
  fc.oneof(
    fc.record({ kind: fc.constant('set' as const), value: fc.integer({ min: 0, max: 2 }) }),
    fc.constant({ kind: 'bump' as const }),
    fc.constant({ kind: 'inc' as const }),
  ),
  { minLength: 1, maxLength: 12 },
);

/** `#key` blocks that the browser renders, after a click shows them. */
const shown = `<script>
  import { $memo, $signal } from 'brumate/signals';
  import { load } from './gate.ts';
  import Box from './Box.brm';
  import Row from './Row.brm';

  let show = $signal(false);
  let k = $signal(0);
  let rows = $signal([1]);
  const post = $memo(load(1));
</script>

#template item() {
  #key (k % 2) { <p id="template">{k}</p> }
}

<button class="show" onClick=(() => (show = true))>s</button>
<button class="same" onClick=(() => (k += 2))>e</button>
<button class="other" onClick=(() => k++)>o</button>
<main>
  #if (show) {
    #key (k % 2) {
      <p id="plain">{k}</p>
      #key (k % 2 === 1) { <p id="nested">{k}</p> }
    }
    #for (row of rows by row) {
      #key (row + (k % 2)) { <p id="row">{k}</p> }
    }
    <Row value=k />
    <Box>
      #key (k % 2) { <p id="content">{k}</p> }
    </Box>
    #loading {
      #key (k % 2) { <p id="loading">{k}</p> }
      <span>{post.name}</span>
    } #else {
      <span>wait</span>
    }
    <{k % 2 === 0 ? 'p' : 'div'} id="tag">{k}</>
    {item()}
  }
</main>
`;

const box = `<script>
  import { $props } from 'brumate/signals';

  const { children } = $props();
</script>

<div>{children}</div>
`;

const shownNames = ['plain', 'nested', 'row', 'component', 'content', 'loading', 'tag', 'template'];

const prepared: { page?: Prepared; derived?: Prepared; kinds?: Prepared; shown?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('key', source);
  prepared.derived = prepare('key-derived', derived);
  prepared.kinds = prepare('key-kinds', kinds, { 'Row.brm': row });
  prepared.shown = prepare('key-shown', shown, { 'Box.brm': box, 'Row.brm': row });
});
afterAll(() => {
  for (const page of [prepared.page, prepared.derived, prepared.kinds, prepared.shown]) {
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
        for (const command of scenario.commands as Command[]) {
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

  it('keeps the server body on a first write that leaves the key equal', async () => {
    opened = await open(prepared.derived!, { start: 0 });
    click('.inc');
    await settleTo(actual, '0:0:1');
    const before = bodies()[0]!;
    click('.s2');
    await settleTo(actual, '2:0:1');
    expect(bodies()[0]).toBe(before);
    expect(actual()).toBe('2:0:1');
  });

  it('keeps each kind of key on a first write that leaves it equal', async () => {
    for (const command of ['same', 'twice']) {
      // oxlint-disable-next-line no-await-in-loop
      opened = await open(prepared.kinds!, { base: 1 });
      const before = elements();
      click(`.${command}`);
      // The text shows that the write reached every body. Writes of one handler that cancel
      // out change no text.
      // oxlint-disable-next-line no-await-in-loop
      await settleTo(() => texts(), command === 'same' ? '2,2,2,2,2,2,2,2,2' : '0,0,0,0,0,0,0,0,0');
      // oxlint-disable-next-line no-await-in-loop
      await idle();
      expect(findRenewed(before)).toEqual([]);
      opened.stop();
    }
  });

  it('renders each kind of key again on a first write that changes it', async () => {
    opened = await open(prepared.kinds!, { base: 1 });
    const before = elements();
    click('.other');
    await settleTo(() => texts(), '1,1,1,1,1,1,1,1,1');
    expect(findRenewed(before)).toEqual(names);
  });

  it('keeps the bodies that the browser rendered on a write that leaves each key equal', async () => {
    opened = await open(prepared.shown!, {});
    click('.show');
    function all(value: string): string {
      return Array.from(shownNames, () => value).join();
    }
    await settleTo(() => texts(shownNames), all('0'));
    await idle();
    const before = elements(shownNames);
    click('.same');
    await settleTo(() => texts(shownNames), all('2'));
    await idle();
    expect(findRenewed(before, shownNames)).toEqual([]);
    click('.other');
    await settleTo(() => texts(shownNames), all('3'));
    await idle();
    expect(findRenewed(before, shownNames)).toEqual(shownNames);
    // The bodies that the changed keys rendered have their keys too.
    const renewed = elements(shownNames);
    click('.same');
    await settleTo(() => texts(shownNames), all('5'));
    await idle();
    expect(findRenewed(renewed, shownNames)).toEqual([]);
  });

  it('handles the rejections of the promises of a key on the server', async () => {
    const page = prepare(
      'key-rejected',
      `<script>
  import { $signal } from 'brumate/signals';

  async function fail(value: string): Promise<never> {
    throw new Error(value);
  }

  let k = $signal(0);
</script>

<button onClick=(() => k++)>+</button>
#key (fail(\`promise \${k}\`)) { <p>body</p> }
#key ([k, fail('array')]) { <p>body</p> }
#key ({ p: fail(\`object \${k}\`) }) { <p>body</p> }
`,
    );
    const rejected: unknown[] = [];
    function collect(reason: unknown): void {
      rejected.push(reason);
    }
    process.on('unhandledRejection', collect);
    try {
      opened = await open(page, {});
      // Node reports an unhandled rejection after the microtasks of the turn.
      await pause(20);
      expect(rejected).toEqual([]);
    } finally {
      process.off('unhandledRejection', collect);
      release(page);
    }
  });
});
