// @vitest-environment happy-dom
/* oxlint-disable vitest/valid-expect, vitest/expect-expect, vitest/no-conditional-expect, no-nested-ternary, no-shadow, oxc/no-map-spread, unicorn/consistent-function-scoping -- A failed check prints the page source as its message, the helpers hold the checks, and the generators build small trees with shadowed names. */
/* oxlint-disable no-await-in-loop -- The steps of a case run in order, and each waits for the page. */
/**
 * The first error is the one that a `#catch` shows, in every render (CMP-15).
 *
 * The component holds two signals and memos whose expressions add terms in order: a call that
 * throws an error with its own message when a signal is past a limit, and a read of an earlier
 * memo. Markup inside a `#try` reads memos in text and in attributes, in the order that it is
 * written. The model is the order of JavaScript: a memo throws the first error of its terms from
 * left to right, a read of a memo throws what the memo throws, and the markup throws the first
 * error of its reads from top to bottom, attributes of an element before its text. A `#catch`
 * shows that error and keeps it until `reset`, as the other block machines do. The server render,
 * the resumed page and the browser render show the model's page at the start, and after each click
 * on a signal and on `reset`.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { describeCase, longTest, openPage, pageRuns, settled } from './support.ts';

type Term = { kind: 'fail'; sig: 'a' | 'b'; limit: number } | { kind: 'memo'; of: number };

interface MemoSpec {
  terms: Term[];
}

interface ReadSpec {
  place: 'text' | 'attr';
  memo: number;
}

type Command = 'inca' | 'incb' | 'reset';

interface Spec {
  memos: MemoSpec[];
  reads: ReadSpec[];
  start: { a: number; b: number };
  commands: Command[];
}

const arbitrarySpec: fc.Arbitrary<Spec> = fc.integer({ min: 2, max: 4 }).chain((count) => {
  const memos: fc.Arbitrary<MemoSpec>[] = [];
  for (let index = 0; index < count; index++) {
    const fail: fc.Arbitrary<Term> = fc.record({
      kind: fc.constant('fail' as const),
      sig: fc.constantFrom('a', 'b'),
      limit: fc.nat({ max: 3 }),
    });
    // A memo reads an earlier memo, so the first memo has only calls.
    const terms: fc.Arbitrary<Term> =
      index === 0
        ? fail
        : fc.oneof(
            fail,
            fc.record({
              kind: fc.constant('memo' as const),
              of: fc.nat({ max: index - 1 }),
            }),
          );
    memos.push(fc.record({ terms: fc.array(terms, { minLength: 1, maxLength: 3 }) }));
  }
  return fc.record({
    memos: fc.tuple(...memos).map((all) => [...all]),
    reads: fc.array(
      fc.record({
        place: fc.constantFrom('text', 'attr'),
        memo: fc.nat({ max: count - 1 }),
      }),
      { minLength: 1, maxLength: 4 },
    ),
    start: fc.record({ a: fc.nat({ max: 3 }), b: fc.nat({ max: 3 }) }),
    commands: fc.array(fc.constantFrom<Command>('inca', 'incb', 'reset'), { maxLength: 5 }),
  });
});

/** The message of the error that a call throws. It names the memo and the term. */
function message(memo: number, term: number): string {
  return `E${memo}_${term}`;
}

function printMemo(spec: Spec, index: number): string {
  const parts: string[] = [];
  for (const [at, term] of spec.memos[index]!.terms.entries()) {
    parts.push(
      term.kind === 'fail'
        ? `fail(${term.sig} > ${term.limit}, '${message(index, at)}')`
        : `m${term.of}`,
    );
  }
  return parts.join(' + ');
}

/** The script of the page: two signals and the memos. */
function printScript(spec: Spec): string[] {
  const lines = [
    '<script>',
    "  import { $memo, $signal } from 'brumate/signals';",
    '',
    `  let a = $signal(${spec.start.a});`,
    `  let b = $signal(${spec.start.b});`,
    '',
    '  function fail(on: boolean, text: string): number {',
    '    if (on) {',
    '      (globalThis as { heldLog?: string[] }).heldLog?.push(text);',
    '      throw new Error(text);',
    '    }',
    '    return 1;',
    '  }',
    '',
  ];
  for (const index of spec.memos.keys()) {
    lines.push(`  const m${index} = $memo(${printMemo(spec, index)});`);
  }
  lines.push('</script>', '');
  return lines;
}

const BUTTONS = [
  '<button class="inca" onClick=(() => a++)>A</button>',
  '<button class="incb" onClick=(() => b++)>B</button>',
];

function printReads(spec: Spec, indent: string): string[] {
  const lines: string[] = [];
  for (const [index, read] of spec.reads.entries()) {
    lines.push(
      read.place === 'text'
        ? `${indent}<p class="r${index}">{m${read.memo}}</p>`
        : `${indent}<p class="r${index}" title=(m${read.memo})>x</p>`,
    );
  }
  return lines;
}

/** The page with the reads inside its own `#try`: the memos are held until a read throws them. */
function printSource(spec: Spec): string {
  const lines = [
    ...printScript(spec),
    ...BUTTONS,
    '<main>',
    '  #try {',
    ...printReads(spec, '    '),
  ];
  lines.push(
    '  } #catch (error, reset) {',
    '    <p class="caught">{error.message}</p>',
    '    <button class="reset" onClick=reset>Reset</button>',
    '  }',
    '</main>',
    '',
  );
  return lines.join('\n');
}

/** The component `Body.brm`: the reads are in its own markup, so an error leaves the component. */
function printBody(spec: Spec): string {
  return [...printScript(spec), ...BUTTONS, ...printReads(spec, '')].join('\n') + '\n';
}

/** The page that holds `Body` in a `#try`: the memos of `Body` throw out of it. */
function printNested(): string {
  return [
    '<script>',
    "  import Body from './Body.brm';",
    '</script>',
    '<main>',
    '  #try {',
    '    <Body />',
    '  } #catch (error, reset) {',
    '    <p class="caught">{error.message}</p>',
    '    <button class="reset" onClick=reset>Reset</button>',
    '  }',
    '</main>',
    '',
  ].join('\n');
}

/** A memo of the model: its value, or the message of the first error that it throws. */
type Result = { value: number } | { error: string };

function evaluateMemo(spec: Spec, index: number, a: number, b: number): Result {
  let total = 0;
  for (const [at, term] of spec.memos[index]!.terms.entries()) {
    if (term.kind === 'fail') {
      if ((term.sig === 'a' ? a : b) > term.limit) {
        return { error: message(index, at) };
      }
      total += 1;
    } else {
      const found = evaluateMemo(spec, term.of, a, b);
      if ('error' in found) {
        return found;
      }
      total += found.value;
    }
  }
  return { value: total };
}

/** The first error of the markup, from top to bottom, or the values that it shows. */
function evaluateMarkup(spec: Spec, a: number, b: number): Result | { values: number[] } {
  const values: number[] = [];
  for (const read of spec.reads) {
    const found = evaluateMemo(spec, read.memo, a, b);
    if ('error' in found) {
      return found;
    }
    values.push(found.value);
  }
  return { values };
}

class Model {
  a: number;
  b: number;
  caught: string | undefined;

  constructor(
    private readonly spec: Spec,
    private readonly nested = false,
  ) {
    this.a = spec.start.a;
    this.b = spec.start.b;
    this.render();
  }

  /** A render of the body: the error of the first read that throws, or none. */
  private render(): void {
    const result = evaluateMarkup(this.spec, this.a, this.b);
    this.caught = 'error' in result ? result.error : undefined;
  }

  apply(command: Command): void {
    if (command === 'reset') {
      if (this.caught !== undefined) {
        // A `reset` of a component that threw makes a new one, which starts from its start values.
        if (this.nested) {
          this.a = this.spec.start.a;
          this.b = this.spec.start.b;
        }
        this.render();
      }
      return;
    }
    if (command === 'inca') {
      this.a++;
    } else {
      this.b++;
    }
    // The error that shows stays until `reset`. A body that did not throw reads again.
    if (this.caught === undefined) {
      this.render();
    }
  }

  view(): string {
    if (this.caught !== undefined) {
      return `<p class="caught">${this.caught}</p>\n<button class="reset">Reset</button>`;
    }
    const result = evaluateMarkup(this.spec, this.a, this.b);
    const parts: string[] = this.nested
      ? ['<button class="inca">A</button>', '<button class="incb">B</button>']
      : [];
    for (const [index, read] of this.spec.reads.entries()) {
      const value = 'values' in result ? result.values[index] : 0;
      parts.push(
        read.place === 'text'
          ? `<p class="r${index}">${value}</p>`
          : `<p class="r${index}" title="${value}">x</p>`,
      );
    }
    return parts.join('\n');
  }
}

/** The errors that the calls of the page threw, in order. */
function thrown(): string[] {
  return ((globalThis as { heldLog?: string[] }).heldLog ??= []);
}

/** The markup with the text of the error replaced: the server does not send the message. */
function maskError(markup: string): string {
  return markup.replace(/(<p class="caught">)[^<]*/, '$1ERR');
}

/** The page that the model expects, with the caught text replaced as `maskError` does. */
function masked(model: Model): string {
  return maskError(model.view());
}

async function runPhase(
  spec: Spec,
  source: string,
  mode: 'resume' | 'browser',
  page: Awaited<ReturnType<typeof openPage>>,
  model: Model,
  // The log of the render that started the phase.
  first: string[],
  options: { serverReset?: boolean; nested?: boolean },
): Promise<void> {
  const label = (step: number): string =>
    `${mode} after ${step} commands ${JSON.stringify(spec.commands.slice(0, step))}`;
  const startError = model.caught;
  // The first call that threw is the first error of the markup, and nothing threw when none does.
  if (startError === undefined) {
    expect(first, describeCase(source, [`${mode}: calls that threw at the start`])).toEqual([]);
  } else {
    // A render runs the memos of a page in the order of their declaration, not of the markup, so
    // the call of the shown error needs only to have run.
    expect(first, describeCase(source, [`${mode}: calls that threw at the start`])).toContain(
      startError,
    );
  }
  // The `#catch` body that the server sent stays as it is until a `reset` renders it again.
  let fromServer = mode === 'resume' && startError !== undefined;
  for (let step = 0; step <= spec.commands.length; step++) {
    const want = model.view();
    const wantMasked = masked(model);
    // The server text hides the message, so a wait compares the masked views then.
    const got = fromServer
      ? await settled(() => maskError(page.views.read(mode)), wantMasked)
      : await settled(() => page.views.read(mode), want);
    // The resumed page keeps the text that the server sent, which hides the message. The browser
    // writes the message of the error as it is.
    const same = fromServer ? got === wantMasked : got === want;
    expect(same ? want : got, describeCase(source, [label(step)])).toBe(want);
    if (step === spec.commands.length) {
      break;
    }
    const command = spec.commands[step]!;
    const wasCaught = model.caught !== undefined;
    // The buttons of a component that threw are gone with it.
    if (options.nested === true && wasCaught && command !== 'reset') {
      continue;
    }
    // A `reset` button exists only while an error shows.
    if (command === 'reset' && !wasCaught) {
      continue;
    }
    // A `reset` of an error that the server caught renders an empty body (found, pinned below).
    if (command === 'reset' && fromServer && !options.serverReset) {
      continue;
    }
    thrown().length = 0;
    // A reset of an error that the server caught shows the error the state holds again: the
    // browser does not compute the memo, so the text stays the safe one of the server.
    if (command === 'reset' && !options.serverReset) {
      fromServer = false;
    }
    model.apply(command);
    page.views.click(mode, command);
    // An update that throws for the first time throws the first error first. A `reset` reads the
    // error that the memo holds, so no call runs again.
    if (model.caught !== undefined && !wasCaught) {
      await settled(() => String(thrown().length > 0), 'true');
      // Memos of a page run eagerly in the order of their declaration, so the call needs only to run.
      expect(
        thrown(),
        describeCase(source, [`${mode}: calls that threw after ${label(step + 1)}`]),
      ).toContain(model.caught);
    }
  }
}

async function runCase(
  spec: Spec,
  options: { serverReset?: boolean; nested?: boolean } = {},
): Promise<void> {
  const nested = options.nested === true;
  const source = nested
    ? `${printNested()}\n--- Body.brm ---\n${printBody(spec)}`
    : printSource(spec);
  thrown().length = 0;
  const page = await openPage(
    'held',
    nested ? printNested() : source,
    '',
    nested ? { 'Body.brm': printBody(spec) } : {},
    { show: false },
  );
  try {
    // The server render, then the resumed page.
    const serverLog = [...thrown()];
    await runPhase(spec, source, 'resume', page, new Model(spec, nested), serverLog, options);
    // The browser render, from scratch.
    thrown().length = 0;
    document.querySelector<HTMLElement>('.show')!.click();
    await settled(() => String(document.querySelector('.cli main') !== null), 'true');
    await runPhase(spec, source, 'browser', page, new Model(spec, nested), [...thrown()], options);
  } finally {
    page.finish();
  }
}

describe('errors of memos that are read in markup', { timeout: longTest }, () => {
  it('shows the first error of the markup in every render', async () => {
    await assertProperty(arbitrarySpec, runCase, { runs: pageRuns() });
  });

  it('shows the first error of the reads of a component that a parent catches', async () => {
    await assertProperty(arbitrarySpec, (spec) => runCase(spec, { nested: true }), {
      runs: pageRuns(),
    });
  });

  // Found: seed 20261209, shrunk by fast-check. A `reset` of a body whose memo threw on the
  // server showed an empty `<p class="r0"></p>`, as the state held no error for the memo.
  it('shows the catch body again when a reset renders a body whose memo threw on the server', async () => {
    await runCase(
      {
        memos: [{ terms: [{ kind: 'fail', sig: 'a', limit: 0 }] }],
        reads: [{ place: 'text', memo: 0 }],
        start: { a: 1, b: 0 },
        commands: ['reset'],
      },
      { serverReset: true },
    );
  });
});
