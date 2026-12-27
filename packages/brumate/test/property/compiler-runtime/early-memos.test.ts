// @vitest-environment happy-dom
/* oxlint-disable vitest/valid-expect, vitest/expect-expect, vitest/no-conditional-expect, no-nested-ternary, no-shadow, oxc/no-map-spread, unicorn/consistent-function-scoping -- A failed check prints the page source as its message, the helpers hold the checks, and the generators build small trees with shadowed names. */
/* oxlint-disable no-await-in-loop -- The steps of a case run in order, and each waits for the page. */
/**
 * A memo that always gives a primitive is computed early without a throw where the render would
 * not throw (CMP-14).
 *
 * The component holds a list of `n` items, a signal `a` that buttons raise past the end of the
 * list, and memos over `a` and the list: a sum, a read of `list[a].v` (which throws when `a` is
 * past the end), a guarded read, and memos of other memos. A memo is read in markup always (only
 * when it cannot throw), only inside `#if (a < n)`, or not at all. The model computes each memo as
 * the source reads, and a memo that throws only matters where a read is shown. So the server render
 * at any start, the resumed page and the browser render show the model's text after each click,
 * and no render throws and the loader reports no error: a memo nobody reads, or reads under a guard
 * that is false, never throws.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { errors } from '../block-machines/harness.ts';
import { describeCase, longTest, openPage, pageRuns, settled } from './support.ts';
import type { Mode } from './support.ts';

type Kind = 'sum' | 'item' | 'safeItem' | 'chain';
type Read = 'always' | 'guarded' | 'never';

interface MemoSpec {
  kind: Kind;
  /** The memo that a `chain` reads. It is an earlier memo. */
  of: number;
  /** A constant that the expression adds. */
  k: number;
  read: Read;
}

interface Spec {
  /** The length of the list. */
  n: number;
  start: number;
  memos: MemoSpec[];
  clicks: number;
}

const arbitraryMemo: fc.Arbitrary<MemoSpec> = fc.record({
  kind: fc.constantFrom('sum', 'item', 'safeItem', 'chain'),
  of: fc.nat({ max: 2 }),
  k: fc.nat({ max: 5 }),
  read: fc.constantFrom('always', 'guarded', 'never'),
});

const arbitrarySpec: fc.Arbitrary<Spec> = fc.record({
  n: fc.integer({ min: 1, max: 3 }),
  start: fc.nat({ max: 4 }),
  memos: fc.array(arbitraryMemo, { minLength: 1, maxLength: 3 }),
  clicks: fc.nat({ max: 5 }),
});

/** A memo of the model: a number, or `undefined` for a throw. */
type Value = number | undefined;

function memoValue(spec: Spec, index: number, a: number): Value {
  const memo = spec.memos[index]!;
  switch (memo.kind) {
    case 'sum':
      return a + memo.k;
    case 'item':
      return a < spec.n ? a + 1 + memo.k : undefined;
    case 'safeItem':
      return a < spec.n ? a + 1 + memo.k : -memo.k;
    case 'chain': {
      // A chain reads an earlier memo, or a sum when there is none.
      const source = memo.of < index ? memoValue(spec, memo.of, a) : a;
      return source === undefined ? undefined : source + memo.k;
    }
  }
}

/** True when the memo gives a number for every value of `a`. */
function neverThrows(spec: Spec, index: number): boolean {
  const memo = spec.memos[index]!;
  switch (memo.kind) {
    case 'sum':
    case 'safeItem':
      return true;
    case 'item':
      return false;
    case 'chain':
      return memo.of < index ? neverThrows(spec, memo.of) : true;
  }
}

/** The read of a memo that the source prints: an `always` read of a memo that can throw is guarded. */
function readOf(spec: Spec, index: number): Read {
  const memo = spec.memos[index]!;
  return memo.read === 'always' && !neverThrows(spec, index) ? 'guarded' : memo.read;
}

function printMemo(spec: Spec, index: number): string {
  const memo = spec.memos[index]!;
  switch (memo.kind) {
    case 'sum':
      return `a + ${memo.k}`;
    case 'item':
      return `list[a].v + ${memo.k}`;
    case 'safeItem':
      return `a < ${spec.n} ? list[a].v + ${memo.k} : -${memo.k}`;
    case 'chain':
      return memo.of < index ? `m${memo.of} + ${memo.k}` : `a + ${memo.k}`;
  }
}

function printSource(spec: Spec): string {
  const items: string[] = [];
  for (let at = 0; at < spec.n; at++) {
    items.push(`{ v: ${at + 1} }`);
  }
  const lines = [
    '<script>',
    "  import { $memo, $signal } from 'brumate/signals';",
    '',
    `  const list = [${items.join(', ')}];`,
    `  let a = $signal(${spec.start});`,
  ];
  for (const index of spec.memos.keys()) {
    lines.push(`  const m${index} = $memo(${printMemo(spec, index)});`);
  }
  lines.push(
    '</script>',
    '',
    '<button class="inc" onClick=(() => a++)>Inc</button>',
    '<main>',
    '  <p class="a">{a}</p>',
  );
  for (const index of spec.memos.keys()) {
    const read = readOf(spec, index);
    if (read === 'always') {
      lines.push(`  <p class="m${index}">{m${index}}</p>`);
    } else if (read === 'guarded') {
      lines.push(`  #if (a < ${spec.n}) {`, `    <p class="m${index}">{m${index}}</p>`, '  }');
    }
  }
  lines.push('</main>', '');
  return lines.join('\n');
}

/** The markup of `main` that the model expects. */
function expected(spec: Spec, a: number): string {
  const parts = [`<p class="a">${a}</p>`];
  for (const index of spec.memos.keys()) {
    const read = readOf(spec, index);
    if (read === 'always' || (read === 'guarded' && a < spec.n)) {
      parts.push(`<p class="m${index}">${memoValue(spec, index, a)}</p>`);
    }
  }
  return parts.join('\n');
}

const modes: Mode[] = ['server', 'resume', 'browser'];

async function runCase(spec: Spec): Promise<void> {
  const source = printSource(spec);
  // The server render and the browser render both throw out of `openPage` if a memo throws early.
  const page = await openPage('early', source, '');
  try {
    let a = spec.start;
    for (let step = 0; step <= spec.clicks; step++) {
      for (const mode of modes) {
        if (mode === 'server' && step > 0) {
          continue;
        }
        const want = expected(spec, a);
        const got = await settled(() => page.views.read(mode), want);
        expect(got, describeCase(source, [`${mode} after ${step} clicks`])).toBe(want);
      }
      expect(errors, describeCase(source, [`errors of the loader after ${step} clicks`])).toEqual(
        [],
      );
      if (step < spec.clicks) {
        a++;
        page.views.click('resume', 'inc');
        page.views.click('browser', 'inc');
      }
    }
  } finally {
    page.finish();
  }
}

describe('memos that give a primitive', { timeout: longTest }, () => {
  it('computes without a throw where no shown read throws, in every render', async () => {
    await assertProperty(arbitrarySpec, runCase, { runs: pageRuns() });
  });
});
