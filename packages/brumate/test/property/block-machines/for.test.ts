// @vitest-environment happy-dom
/**
 * Machine of keyed `#for` with `#else` (BLK-08, BLK-09, BLK-10).
 *
 * State: the list of keys that the model holds, the element of each key that is in the
 * list, and the elements of keys that left.
 *
 * | State   | Meaning                                 | DOM of the container           |
 * | ------- | --------------------------------------- | ------------------------------ |
 * | empty   | the list has no key                     | only the fallback `p.empty`    |
 * | items   | the list has k >= 1 keys                | one `li` per key, in list order |
 *
 * Command: `set(list)` writes a new list (any subset of the keys in any order, so it
 * covers append, insert, remove, reverse, shuffle, clear and fill).
 *
 * Transitions: every key of the new list shows once, in list order. A key that was in the
 * old list keeps its element (same node). A key that was not in it gets a new element,
 * also when the same key left in an earlier command (fresh scope). A key that left has
 * its element out of the document. The fallback shows exactly when the list is empty.
 * Each row is a component with a counter, inside an `#if`. A kept key keeps the counter
 * (its scope), a new or returning key starts at 0 (a fresh scope). Commands also click the
 * counter of the rows at given places.
 * The start state is rendered by the server or by the browser (a first `set`).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { check, click, longTest, open, prepare, release, settleTo } from './harness.ts';
import type { Opened, Prepared } from './harness.ts';

const source = `<script>
  import { $props, $signal } from 'brumate/signals';
  import Row from './Row.brm';

  const { start } = $props<{ start: number[] }>();
  let rows = $signal<number[]>(start);
  let ver = $signal(0);
</script>

<input class="in" aria-label="List">
<button class="apply" onClick=(() => { rows = JSON.parse(document.querySelector<HTMLInputElement>('.in')!.value); ver++; })>Apply</button>
<span class="ver">{ver}</span>
<ul>
  #if (rows.length >= 0) {
    #for (row of rows by row) {
      <Row label=row />
    } #else {
      <p class="empty">none</p>
    }
  }
</ul>
`;

/** A row is a component with state, so a kept key keeps its scope and a new key starts at 0. */
const row = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { label } = $props<{ label: number }>();
  let n = $signal(0);
</script>

<li class="row"><span class="k">{label}</span><button class="rinc" onClick=(() => n++)>{n}</button></li>
`;

const keys = [0, 1, 2, 3, 4, 5, 6, 7];

const prepared: { page?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('for', source, { 'Row.brm': row });
});
afterAll(() => prepared.page && release(prepared.page));
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

/** What the container holds, as `key` for a row and `empty` for the fallback. */
function actual(): string {
  const shown: string[] = [];
  for (const node of document.querySelector('ul')!.childNodes) {
    if (node.nodeType === 8) {
      continue;
    }
    if (node.nodeType === 3 && node.textContent!.trim() === '') {
      continue;
    }
    if (node instanceof Element && node.localName === 'li') {
      shown.push(node.querySelector('.k')!.textContent!);
    } else if (node instanceof Element && node.className === 'empty') {
      shown.push('empty');
    } else {
      shown.push(`<stray ${node.nodeName}>`);
    }
  }
  return shown.join();
}

function expected(list: number[]): string {
  return list.length === 0 ? 'empty' : list.join();
}

/** The `li` of each key now in the document. */
function rowsByKey(): Map<string, Element> {
  const found = new Map<string, Element>();
  for (const li of document.querySelectorAll('li.row')) {
    found.set(li.querySelector('.k')!.textContent!, li);
  }
  return found;
}

/** The counter text of each row, in page order. */
function readCounters(): string {
  return JSON.stringify(
    [...document.querySelectorAll('li.row .rinc')].map((button) => button.textContent),
  );
}

/** The applies that the open page got, so a step can wait for its own. */
let sent = 0;

/** Applies a list and waits until the page did. */
async function applyAndWait(list: number[]): Promise<void> {
  sent++;
  apply(list);
  await settleTo(() => document.querySelector('.ver')!.textContent!, String(sent));
}

function apply(list: number[]): void {
  document.querySelector<HTMLInputElement>('.in')!.value = JSON.stringify(list);
  click('.apply');
}

const unique = fc.shuffledSubarray(keys);
/** The counter of each row in the document, by key. */
function countsByKey(): Map<string, string> {
  const found = new Map<string, string>();
  for (const li of document.querySelectorAll('li.row')) {
    found.set(li.querySelector('.k')!.textContent!, li.querySelector('.rinc')!.textContent!);
  }
  return found;
}

const scenario = fc.record({
  start: unique,
  // The next list, then the places of the rows whose counter is clicked.
  commands: fc.array(
    fc.record({ next: unique, clicks: fc.array(fc.nat({ max: 7 }), { maxLength: 3 }) }),
    {
      minLength: 1,
      maxLength: 10,
    },
  ),
});

describe('keyed #for machine', { timeout: longTest }, () => {
  it('shows the list in order, keeps the element of a kept key, and makes a new one for a returning key', async () => {
    await assertProperty(scenario, async ({ start, commands }) => {
      opened = await open(prepared.page!, { start });
      expect(actual()).toBe(expected(start));
      let list = start;
      let known = rowsByKey();
      // The state of the component of each row that is in the list.
      let counts = new Map<number, number>(start.map((key) => [key, 0]));
      // Elements that left the list, which must not be in the document.
      const left: Element[] = [];
      for (const { next, clicks } of commands) {
        apply(next);
        // oxlint-disable-next-line no-await-in-loop
        await settleTo(actual, expected(next));
        expect(actual()).toBe(expected(next));
        const now = rowsByKey();
        for (const key of next) {
          const element = now.get(String(key))!;
          if (list.includes(key)) {
            check(element === known.get(String(key)), `key ${key} lost its element`);
          } else {
            // A key that is new, or that came back after it left.
            check(!left.includes(element), `key ${key} came back with an old element`);
          }
        }
        for (const key of list) {
          if (!next.includes(key)) {
            const old = known.get(String(key))!;
            check(!old.isConnected, `key ${key} left, but its element is in the document`);
            left.push(old);
          }
        }
        // A key that stays keeps the state of its component. A new one, or one that came
        // back, starts at 0.
        const kept = new Map<number, number>();
        for (const key of next) {
          kept.set(key, counts.get(key) ?? 0);
        }
        counts = kept;
        for (const place of clicks) {
          if (next.length > 0) {
            const index = place % next.length;
            document.querySelectorAll<HTMLElement>('li.row .rinc')[index]!.click();
            counts.set(next[index]!, counts.get(next[index]!)! + 1);
          }
        }
        const wanted = new Map([...counts].map(([key, n]) => [String(key), String(n)]));
        // oxlint-disable-next-line no-await-in-loop
        await settleTo(() => JSON.stringify([...countsByKey()]), JSON.stringify([...wanted]));
        check(
          JSON.stringify([...countsByKey()]) === JSON.stringify([...wanted]),
          `counters ${JSON.stringify([...countsByKey()])} are not ${JSON.stringify([...wanted])}`,
        );
        // The fallback shows when the list is empty and not otherwise.
        expect(document.querySelectorAll('.empty').length).toBe(next.length === 0 ? 1 : 0);
        list = next;
        known = now;
      }
    });
  });

  it('shows a row per place of the list, also for a repeated key, and server and browser agree', async () => {
    // The inventory (BLK-08) says a repeated key keeps its item once. A repeated key of
    // new items shows one row per place today, so this checks that the two paths agree.
    const repeated = fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 1, maxLength: 8 });
    await assertProperty(repeated, async (list) => {
      opened = await open(prepared.page!, { start: [] });
      apply(list);
      await settleTo(actual, expected(list));
      const browser = actual();
      opened = await open(prepared.page!, { start: list });
      expect(actual()).toBe(browser);
      expect(browser).toBe(expected(list));
      opened.stop();
      opened = undefined;
    });
  });

  // Found: an update of a list with a repeated key leaves the old copies in the page. `mapArray`
  // of Solid reuses old copies in order and closes the rest. Fixed input, from a server render
  // of `[0, 0]` or a browser render of it: apply `[0, 0]` again. Expected 2 rows. Found 3.
  // `[1, 1]` then `[1, 1, 1]` shows 4 rows (expected 3), `[1, 1, 1]` then `[1, 1]` shows 4
  // (expected 2). The first kept row of a key is the only one that `list` keeps in its map.
  // Proposed fix node: for-repeated-key-update (area `runtime/client/lists.ts` `list`).
  // The property below finds it too (seed 20261209, shrunk to a browser render of `[0, 0]`
  // and one more apply of it).
  it.fails('shows two rows when [0, 0] is applied again, from the server and from the browser', async () => {
    // From the server: the page renders `[0, 0]`. From the browser: it renders it itself.
    for (const fromServer of [true, false]) {
      // The cases run one after the other, and each opens its own page.
      // oxlint-disable-next-line no-await-in-loop
      opened = await open(prepared.page!, { start: fromServer ? [0, 0] : [] });
      sent = 0;
      if (!fromServer) {
        // oxlint-disable-next-line no-await-in-loop
        await applyAndWait([0, 0]);
      }
      // oxlint-disable-next-line no-await-in-loop
      await applyAndWait([0, 0]);
      expect(actual()).toBe('0,0');
    }
  });

  // BLK-08 (the rule of the maintainer, as Solid's `mapArray`): every occurrence of a repeated
  // key has its own row. On an update the repeated keys reuse the previous rows in order, the
  // first old copy for the first new copy and so on. Old copies left over close, with their
  // scope. No warning and no error. Checked from a server render and from a browser render.
  it.fails('gives each occurrence of a repeated key a row, and reuses old copies in order', async () => {
    const repeated = fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 6 });
    const scenarioRepeated = fc.record({
      fromServer: fc.boolean(),
      start: repeated,
      commands: fc.array(
        fc.record({ next: repeated, clicks: fc.array(fc.nat({ max: 5 }), { maxLength: 2 }) }),
        { minLength: 1, maxLength: 8 },
      ),
    });
    await assertProperty(scenarioRepeated, async ({ fromServer, start, commands }) => {
      opened = await open(prepared.page!, { start: fromServer ? start : [] });
      sent = 0;
      let list = fromServer ? start : [];
      if (!fromServer && start.length > 0) {
        await applyAndWait(start);
        list = start;
      }
      expect(actual()).toBe(expected(list));
      const seen = new Set<Element>(document.querySelectorAll('li.row'));
      // The row of each place of the list, and the counter that its scope holds.
      let rows = [...document.querySelectorAll('li.row')];
      let counts = list.map(() => 0);
      for (const { next, clicks } of commands) {
        // The old copies of each key, in order.
        const old = new Map<number, number[]>();
        for (const [place, key] of list.entries()) {
          old.set(key, [...(old.get(key) ?? []), place]);
        }
        const reuse: Array<number | undefined> = [];
        for (const key of next) {
          reuse.push(old.get(key)?.shift());
        }
        const closing = [...old.values()].flat();
        const before = rows;
        // oxlint-disable-next-line no-await-in-loop
        await applyAndWait(next);
        check(actual() === expected(next), `${actual()} is not ${expected(next)}`);
        const now = [...document.querySelectorAll('li.row')];
        const nextCounts: number[] = [];
        for (const [place, from] of reuse.entries()) {
          if (from === undefined) {
            check(!seen.has(now[place]!), `place ${place} reused a row that it should not`);
            nextCounts.push(0);
          } else {
            check(now[place] === before[from], `place ${place} did not reuse old copy ${from}`);
            nextCounts.push(counts[from]!);
          }
        }
        for (const place of closing) {
          check(!before[place]!.isConnected, `old copy ${place} did not close`);
        }
        for (const element of now) {
          seen.add(element);
        }
        counts = nextCounts;
        for (const place of clicks) {
          if (next.length > 0) {
            const index = place % next.length;
            document.querySelectorAll<HTMLElement>('li.row .rinc')[index]!.click();
            counts[index]!++;
          }
        }
        const wanted = counts.map(String);
        // oxlint-disable-next-line no-await-in-loop
        await settleTo(readCounters, JSON.stringify(wanted));
        check(
          readCounters() === JSON.stringify(wanted),
          `counters ${readCounters()} are not ${wanted}`,
        );
        rows = now;
        list = next;
      }
    });
  });
});
