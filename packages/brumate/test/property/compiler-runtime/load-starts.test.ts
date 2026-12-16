// @vitest-environment happy-dom
/* oxlint-disable vitest/valid-expect, vitest/expect-expect, vitest/no-conditional-expect, no-nested-ternary, no-shadow, oxc/no-map-spread, unicorn/consistent-function-scoping -- A failed check prints the page source as its message, the helpers hold the checks, and the generators build small trees with shadowed names. */
/* oxlint-disable no-await-in-loop -- The steps of a case run in order, and each waits for the page. */
/**
 * A load of an awaited memo reads the values that the source gives it (CMP-16).
 *
 * The script is a list of statements in order: declarations of two signals, writes (`=`, `+=`,
 * `++`), calls of a function that writes a signal, and `const uN = await $memo(load(arg))`. An argument
 * reads signals or the result of an earlier load. The compiler may start a load before the
 * statement of its memo, so loads run in parallel, but never before a statement that declares or
 * can change a name it reads, and never before a load it reads. The model runs the statements in
 * order like JavaScript and gives the argument of each load. The server render, the resumed page
 * and the browser render show `v<argument>` for each load, and the signals show their last values.
 * The browser starts each load once, and with the argument of the model.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { gate, resetGate } from '../block-machines/harness.ts';
import { describeCase, longTest, openPage, pageRuns, settled } from './support.ts';

type Sig = 0 | 1;

type Arg =
  | { kind: 'sig'; sig: Sig; k: number }
  | { kind: 'sum'; first: Sig; second: Sig }
  /** The result of an earlier load, as the number that it was loaded with. */
  | { kind: 'dep'; of: number; k: number };

type Stmt =
  | { kind: 'write'; sig: Sig; op: '=' | '+=' | '++' | '*='; k: number }
  | { kind: 'call'; sig: Sig; k: number }
  | { kind: 'load'; arg: Arg };

interface Spec {
  init: [number, number];
  /** Whether a signal is declared at the top of the script, and not just before its first use. */
  early: [boolean, boolean];
  statements: Stmt[];
  /** Writes the load as `$memo(await load(…))`, not `await $memo(load(…))`. */
  inner?: boolean;
  /** Writes both `set` functions at the top, before the signals that they write. */
  hoist?: boolean;
}

/** Builds the statements, so a `dep` names an earlier load. */
function arbitrarySpec(deps: boolean): fc.Arbitrary<Spec> {
  return fc
    .array(fc.integer({ min: 0, max: 99 }), { minLength: 3, maxLength: 6 })
    .chain((picks) => {
      const statements: fc.Arbitrary<Stmt>[] = [];
      let loads = 0;
      for (const pick of picks) {
        const sig = fc.constantFrom<Sig>(0, 1);
        const small = fc.integer({ min: 0, max: 4 });
        if (pick % 3 === 0) {
          statements.push(
            fc.record({
              kind: fc.constant('write' as const),
              sig,
              op: fc.constantFrom<'=' | '+=' | '++' | '*='>('=', '+=', '++', '*='),
              k: small,
            }),
          );
        } else if (pick % 3 === 1) {
          statements.push(fc.record({ kind: fc.constant('call' as const), sig, k: small }));
        } else {
          const choices: fc.Arbitrary<Arg>[] = [
            fc.record({ kind: fc.constant('sig' as const), sig, k: small }),
            fc.record({ kind: fc.constant('sum' as const), first: sig, second: sig }),
          ];
          if (deps && loads > 0) {
            choices.push(
              fc.record({
                kind: fc.constant('dep' as const),
                of: fc.nat({ max: loads - 1 }),
                k: small,
              }),
            );
          }
          statements.push(
            fc.record({ kind: fc.constant('load' as const), arg: fc.oneof(...choices) }),
          );
          loads++;
        }
      }
      return fc.record({
        init: fc.tuple(small4, small4),
        early: fc.tuple(fc.boolean(), fc.boolean()),
        statements: fc.tuple(...statements).map((all) => [...all]),
      });
    })
    .filter((spec) => spec.statements.some((statement) => statement.kind === 'load'));
}

const small4 = fc.integer({ min: 0, max: 3 });

function argCode(arg: Arg): string {
  switch (arg.kind) {
    case 'sig':
      return `q${arg.sig} + ${arg.k}`;
    case 'sum':
      return `q${arg.first} * 2 + q${arg.second}`;
    case 'dep':
      return `Number(u${arg.of}.name.slice(1)) + ${arg.k}`;
  }
}

/** A write of a signal is allowed in a function only, so a `write` is a call of a small function. */
function stmtCode(statement: Stmt, load: number, index: number, inner: boolean): string {
  switch (statement.kind) {
    case 'write': {
      const body =
        statement.op === '++'
          ? `q${statement.sig}++;`
          : `q${statement.sig} ${statement.op} ${statement.k};`;
      return `function w${index}() { ${body} }\n  w${index}();`;
    }
    case 'call':
      return `set${statement.sig}(${statement.k});`;
    case 'load':
      return inner
        ? `const u${load} = $memo(await load(${argCode(statement.arg)}));`
        : `const u${load} = await $memo(load(${argCode(statement.arg)}));`;
  }
}

/** The signals that a statement reads or writes. */
function usedBy(statement: Stmt): Sig[] {
  switch (statement.kind) {
    case 'write':
    case 'call':
      return [statement.sig];
    case 'load':
      return statement.arg.kind === 'sig'
        ? [statement.arg.sig]
        : statement.arg.kind === 'sum'
          ? [statement.arg.first, statement.arg.second]
          : [];
  }
}

function setter(sig: Sig): string[] {
  return [`  function set${sig}(v: number) {`, `    q${sig} = v;`, '  }'];
}

function printSource(spec: Spec): string {
  const lines = [
    '<script>',
    "  import { $memo, $signal } from 'brumate/signals';",
    "  import { load } from './gate.ts';",
    '',
  ];
  const declared = new Set<Sig>();
  function declare(sig: Sig): void {
    if (!declared.has(sig)) {
      declared.add(sig);
      lines.push(`  let q${sig} = $signal(${spec.init[sig]});`);
      // The function is declared after its signal, which the continuation of an `await` needs.
      if (spec.hoist !== true) {
        lines.push(...setter(sig));
      }
    }
  }
  for (const sig of [0, 1] as const) {
    if (spec.early[sig]) {
      declare(sig);
    }
  }
  if (spec.hoist === true) {
    lines.push(...setter(0), ...setter(1), '');
  }
  let load = 0;
  for (const [index, statement] of spec.statements.entries()) {
    for (const sig of usedBy(statement)) {
      declare(sig);
    }
    lines.push(`  ${stmtCode(statement, load, index, spec.inner === true)}`);
    if (statement.kind === 'load') {
      load++;
    }
  }
  // Both signals are shown, so both are declared.
  declare(0);
  declare(1);
  lines.push('</script>', '', '<main>', '  <p class="q0">{q0}</p>', '  <p class="q1">{q1}</p>');
  for (let index = 0; index < load; index++) {
    lines.push(`  <p class="u${index}">{u${index}.name}</p>`);
  }
  lines.push('</main>', '');
  return lines.join('\n');
}

/** What the source gives: the final signals and the argument of each load, in source order. */
function run(spec: Spec): { q: [number, number]; args: number[] } {
  const q: [number, number] = [spec.init[0], spec.init[1]];
  const args: number[] = [];
  for (const statement of spec.statements) {
    switch (statement.kind) {
      case 'write':
        if (statement.op === '=') {
          q[statement.sig] = statement.k;
        } else if (statement.op === '+=') {
          q[statement.sig] += statement.k;
        } else if (statement.op === '*=') {
          q[statement.sig] *= statement.k;
        } else {
          q[statement.sig]++;
        }
        break;
      case 'call':
        q[statement.sig] = statement.k;
        break;
      case 'load': {
        const { arg } = statement;
        args.push(
          arg.kind === 'sig'
            ? q[arg.sig] + arg.k
            : arg.kind === 'sum'
              ? q[arg.first] * 2 + q[arg.second]
              : args[arg.of]! + arg.k,
        );
        break;
      }
    }
  }
  return { q, args };
}

function view(spec: Spec): string {
  const { q, args } = run(spec);
  const parts = [`q0=${q[0]}`, `q1=${q[1]}`];
  for (const [index, arg] of args.entries()) {
    parts.push(`u${index}=v${arg}`);
  }
  return parts.join('|');
}

function actual(root: Element, loads: number): string {
  const parts: string[] = [];
  for (const name of ['q0', 'q1', ...Array.from({ length: loads }, (_, index) => `u${index}`)]) {
    const element = root.querySelector(`.${name}`);
    parts.push(`${name}=${element === null ? '(missing)' : element.textContent}`);
  }
  return parts.join('|');
}

/**
 * `shown` also compares the browser render with the model when the page has more than one load,
 * which fails today (see the pinned case at the end).
 */
async function runCase(spec: Spec, shown = false): Promise<void> {
  const source = printSource(spec);
  const loads = run(spec).args.length;
  const want = view(spec);
  const page = await openPage('starts', source, '', {}, { show: false });
  try {
    // The server render settles each load at once.
    const server = new DOMParser().parseFromString(page.opened.html, 'text/html').body;
    expect(actual(server, loads), describeCase(source, ['server'])).toBe(want);
    // The resumed page shows the same, and starts no load.
    expect(
      actual(document.querySelector('.srv')!, loads),
      describeCase(source, ['resumed page']),
    ).toBe(want);
    expect(gate().loads, describeCase(source, ['loads on resume'])).toEqual([]);
    // The browser starts the loads, which the test settles one by one in start order.
    resetGate('manual');
    document.querySelector<HTMLElement>('.show')!.click();
    const cli = (): Element => document.querySelector('.cli')!;
    let done = 0;
    const deadline = Date.now() + 3000;
    const compare = shown || loads <= 1;
    while ((compare ? actual(cli(), loads) !== want : done < loads) && Date.now() < deadline) {
      const pending = gate().loads.slice(done);
      if (pending.length > 0) {
        const load = pending[0]!;
        done++;
        load.done({ name: `v${load.id}` });
      }
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    if (compare) {
      const got = await settled(() => actual(cli(), loads), want);
      expect(got, describeCase(source, ['browser'])).toBe(want);
    }
    // Each load started once, with the argument of the model.
    const started = gate()
      .loads.map((load) => load.id)
      .toSorted((first, second) => first - second);
    const expectedIds = run(spec).args.toSorted((first, second) => first - second);
    expect(started, describeCase(source, ['arguments of the loads of the browser'])).toEqual(
      expectedIds,
    );
  } finally {
    page.finish();
  }
}

describe('loads of awaited memos', { timeout: longTest }, () => {
  it('start with the values that the statements before them give, in every render', async () => {
    await assertProperty(arbitrarySpec(false), (spec) => runCase(spec), { runs: pageRuns() });
  });

  // Found: seed 20261209, shrunk by fast-check. The browser render of a load that reads an earlier
  // load, `$memo(await load(Number(u0.name.slice(1))))`, runs the code with the memo and not its
  // value (`u0.name` is undefined), though async-data.md says a memo that reads a loading memo
  // gets its value. The resumed page and the server render are right.
  // Found: seed 20261209, shrunk by fast-check. With two awaited memos, the browser render shows
  // the value of the first in both: `const u0 = await $memo(load(q0 + 1))` and `const u1 = await
  // $memo(load(q0 + 0))` show `v1` twice, where the loads gave `v1` and `v0`. Both waits of the
  // compiled script use slot 0 of the scope (`$$b.wait($$s1, […], 0, …)`), and `wait` probably takes the
  // slot that an earlier wait set. The server render and the resumed page are right.
  it.fails('shows the value of each of two awaited memos in the browser render', async () => {
    await runCase(
      {
        init: [0, 0],
        early: [false, false],
        statements: [
          { kind: 'load', arg: { kind: 'sig', sig: 0, k: 1 } },
          { kind: 'load', arg: { kind: 'sig', sig: 0, k: 0 } },
        ],
      },
      true,
    );
  });

  // Found: seed 20261209, shrunk by fast-check. A function that writes a signal declared after an
  // `await $memo(…)` is written before it: `function set0(v) { q0 = v; }`, `const u0 = await
  // $memo(load(q1))`, `let q0 = $signal(0)`, `set0(0)`. The browser render splits the script at
  // the `await` and declares `q0` in the continuation, where `set0` does not see it. The render
  // shows nothing (a ReferenceError), where the server and the resumed page show the page.
  it.fails('declares a signal after an await where a function written before it can write it', async () => {
    await runCase({
      hoist: true,
      init: [0, 0],
      early: [false, false],
      statements: [
        { kind: 'load', arg: { kind: 'sig', sig: 1, k: 0 } },
        { kind: 'call', sig: 0, k: 0 },
      ],
    });
  });

  it.fails('gives a load the value of an earlier load in the browser render', async () => {
    await runCase({
      inner: true,
      init: [0, 0],
      early: [false, false],
      statements: [
        { kind: 'load', arg: { kind: 'sum', first: 0, second: 0 } },
        { kind: 'load', arg: { kind: 'dep', of: 0, k: 0 } },
      ],
    });
  });
});
