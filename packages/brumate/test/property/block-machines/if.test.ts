// @vitest-environment happy-dom
/**
 * Machine of `#if` and `#switch` (BLK-01).
 *
 * State: the index of the shown body for each block, a function of one number `n`.
 *
 * | Block                              | Index of `n` 0 1 2 3 4 |
 * | ---------------------------------- | ---------------------- |
 * | `#if`, `#else if`, `#else` (c1)    | 0 1 2 2 2              |
 * | `#if`, `#else if` (c2, no else)    | 0 -1 -1 1 -1           |
 * | `#switch` with `#default` (c3)     | 0 1 2 2 2              |
 *
 * Command: `set(v)` writes `n = v` (0 to 4).
 *
 * Transitions: the index of a block changes to the index of the new `n`. Then the
 * block shows exactly its body (or nothing for -1). A body whose index did not change
 * keeps its nodes, and a body whose index changed has new nodes. Nothing else is
 * between the markers: the container holds only the `p` of the shown bodies, in order.
 * The start state is rendered by the server (`start` prop) or by the browser (a first
 * command).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { check, click, longTest, open, prepare, release, settleTo } from './harness.ts';
import type { Opened, Prepared } from './harness.ts';

const source = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { start } = $props<{ start: number }>();
  let n = $signal(start);
</script>

<button class="s0" onClick=(() => (n = 0))>0</button>
<button class="s1" onClick=(() => (n = 1))>1</button>
<button class="s2" onClick=(() => (n = 2))>2</button>
<button class="s3" onClick=(() => (n = 3))>3</button>
<button class="s4" onClick=(() => (n = 4))>4</button>
<main>
  #if (n === 0) {
    <p class="c1">A</p>
  } #else if (n === 1) {
    <p class="c1">B</p>
  } #else {
    <p class="c1">C</p>
  }
  #if (n === 0) {
    <p class="c2">X</p>
  } #else if (n === 3) {
    <p class="c2">Y</p>
  }
  #switch {
    #case (n === 0) {
      <p class="c3">S0</p>
    }
    #case (n === 1) {
      <p class="c3">S1</p>
    }
    #default {
      <p class="c3">SD</p>
    }
  }
</main>
`;

/** The index of the shown body of each block. */
function indexes(n: number): number[] {
  let chain = 2;
  let single = -1;
  if (n === 0) {
    chain = 0;
    single = 0;
  } else if (n === 1) {
    chain = 1;
  } else if (n === 3) {
    single = 1;
  }
  return [chain, single, chain];
}

const texts = [
  ['A', 'B', 'C'],
  ['X', 'Y'],
  ['S0', 'S1', 'SD'],
];

function expectedTexts(n: number): string {
  const shown: string[] = [];
  for (const [block, index] of indexes(n).entries()) {
    if (index >= 0) {
      shown.push(texts[block]![index]!);
    }
  }
  return shown.join();
}

function main(): Element {
  return document.querySelector('main')!;
}

/** The texts of the shown bodies, or a description of anything else in the container. */
function actualTexts(): string {
  const shown: string[] = [];
  for (const node of main().childNodes) {
    if (node.nodeType === 8) {
      continue;
    }
    if (node.nodeType === 3 && node.textContent!.trim() === '') {
      continue;
    }
    if (node instanceof Element && node.localName === 'p') {
      shown.push(node.textContent!);
    } else {
      shown.push(`<stray ${node.nodeName}>`);
    }
  }
  return shown.join();
}

/** The `p` of each block, by block. */
function elements(): Array<Element | null> {
  return [1, 2, 3].map((block) => main().querySelector(`.c${block}`));
}

const prepared: { page?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('if', source);
});
afterAll(() => release(prepared.page!));
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

const scenario = fc.record({
  start: fc.integer({ min: 0, max: 4 }),
  commands: fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 1, maxLength: 12 }),
});

describe('#if and #switch machine', { timeout: longTest }, () => {
  it('shows exactly the body of the current index and keeps the nodes of an unchanged index', async () => {
    await assertProperty(scenario, async ({ start, commands }) => {
      opened = await open(prepared.page!, { start });
      let n = start;
      expect(actualTexts()).toBe(expectedTexts(n));
      for (const value of commands) {
        const before = elements();
        const was = indexes(n);
        click(`.s${value}`);
        n = value;
        // oxlint-disable-next-line no-await-in-loop
        await settleTo(actualTexts, expectedTexts(n));
        expect(actualTexts()).toBe(expectedTexts(n));
        const after = elements();
        const now = indexes(n);
        for (const [block, index] of now.entries()) {
          const same = after[block] === before[block];
          if (index < 0) {
            check(after[block] === null, `block ${block} shows a body for index -1`);
          } else if (index === was[block]) {
            check(same, `block ${block} rendered again for the same index ${index}`);
          } else {
            check(!same, `block ${block} kept its body for the new index ${index}`);
          }
        }
      }
      opened.stop();
      opened = undefined;
    });
  });

  it('server and browser renders of the same state agree', async () => {
    await assertProperty(fc.integer({ min: 0, max: 4 }), async (value) => {
      // The browser renders `value` after a command from another start.
      const other = (value + 1) % 5;
      opened = await open(prepared.page!, { start: other });
      click(`.s${value}`);
      await settleTo(actualTexts, expectedTexts(value));
      const browser = actualTexts();
      opened.stop();
      opened = await open(prepared.page!, { start: value });
      expect(actualTexts()).toBe(browser);
      opened.stop();
      opened = undefined;
    });
  });
});
