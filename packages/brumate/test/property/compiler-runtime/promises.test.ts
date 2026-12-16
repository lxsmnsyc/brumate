// @vitest-environment happy-dom
/* oxlint-disable vitest/valid-expect, vitest/expect-expect, vitest/no-conditional-expect, no-nested-ternary, no-shadow, oxc/no-map-spread, unicorn/consistent-function-scoping -- A failed check prints the page source as its message, the helpers hold the checks, and the generators build small trees with shadowed names. */
/* oxlint-disable no-await-in-loop -- The steps of a case run in order, and each waits for the page. */
/**
 * A value that can be a promise is written once it settles, the latest wins, and a value that
 * cannot is written at once (CMP-13).
 *
 * The page holds two signals and a list of expressions, each in text, in an attribute or in a
 * spread. An expression is a plain value (`'p' + a`), a call of a sync function, a call of an async
 * function (a load that a command of the test settles), or a choice between a load and a plain
 * value. The model follows `website/docs/async-data.md` (Promises in markup): a sync value shows at
 * once, a promise keeps what is shown until it settles, and when a newer value replaced a promise
 * that has not settled, the promise changes nothing (the latest wins). The resumed page and the
 * browser render each start from their model and take the same commands: click a button (a signal
 * changes) or settle one of the pending loads. The loads of the server render settle at once.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { gate, resetGate } from '../block-machines/harness.ts';
import { describeCase, longTest, openPage, pageRuns, settled } from './support.ts';

type Form = 'plain' | 'fmt' | 'load' | 'mixed';
type Place = 'text' | 'attr' | 'spread';

interface Expression {
  sig: 'a' | 'b';
  form: Form;
  place: Place;
}

type Command = { kind: 'click'; sig: 'a' | 'b' } | { kind: 'settle'; pick: number };

interface Spec {
  expressions: Expression[];
  commands: Command[];
}

const arbitrarySpec: fc.Arbitrary<Spec> = fc.record({
  expressions: fc.array(
    fc.record({
      sig: fc.constantFrom('a', 'b'),
      form: fc.constantFrom('plain', 'fmt', 'load', 'load', 'mixed', 'mixed'),
      place: fc.constantFrom('text', 'attr', 'spread'),
    }),
    { minLength: 1, maxLength: 4 },
  ),
  commands: fc.array(
    fc.oneof(
      fc.record({ kind: fc.constant('click' as const), sig: fc.constantFrom('a', 'b') }),
      fc.record({ kind: fc.constant('settle' as const), pick: fc.nat({ max: 9 }) }),
    ),
    { maxLength: 8 },
  ),
});

function code(expression: Expression, tag: number): string {
  const { sig } = expression;
  switch (expression.form) {
    case 'plain':
      return `'p' + ${sig}`;
    case 'fmt':
      return `fmt(${sig})`;
    case 'load':
      return `label(${sig}, ${tag})`;
    case 'mixed':
      return `${sig} % 2 === 0 ? label(${sig}, ${tag}) : 'odd' + ${sig}`;
  }
}

function printSource(spec: Spec): string {
  const lines = [
    '<script>',
    "  import { $signal } from 'brumate/signals';",
    "  import { load } from './gate.ts';",
    '',
    '  let a = $signal(0);',
    '  let b = $signal(0);',
    '',
    '  async function label(n: number, tag: number): Promise<string> {',
    '    const found = await load(tag * 10 + n);',
    '    return found.name;',
    '  }',
    '  function fmt(n: number): string {',
    "    return 'f' + n;",
    '  }',
    '</script>',
    '',
    '<button class="inca" onClick=(() => a++)>A</button>',
    '<button class="incb" onClick=(() => b++)>B</button>',
    '<main>',
  ];
  for (const [index, expression] of spec.expressions.entries()) {
    const value = code(expression, index);
    switch (expression.place) {
      case 'text':
        lines.push(`  <p class="e${index}">{${value}}</p>`);
        break;
      case 'attr':
        lines.push(`  <p class="e${index}" title=(${value})>x</p>`);
        break;
      case 'spread':
        lines.push(`  <p class="e${index}" {...{ title: ${value} }}>x</p>`);
        break;
    }
  }
  lines.push('</main>', '');
  return lines.join('\n');
}

/** What an expression gives for a value of its signal: a sync string, or the load of an ID. */
function evaluate(
  expression: Expression,
  tag: number,
  n: number,
): { sync?: string; load?: number } {
  switch (expression.form) {
    case 'plain':
      return { sync: `p${n}` };
    case 'fmt':
      return { sync: `f${n}` };
    case 'load':
      return { load: tag * 10 + n };
    case 'mixed':
      return n % 2 === 0 ? { load: tag * 10 + n } : { sync: `odd${n}` };
  }
}

/** The model of one render: what each expression shows and which value is the latest. */
class Model {
  shown: (string | undefined)[] = [];
  /** The ID of the load that is the latest value, or the negative count of a sync value. */
  latest: number[] = [];
  /** The loads that the render started, in order. */
  started: number[] = [];
  signals = { a: 0, b: 0 };
  private sync = 0;
  /**
   * The loads that the first render waits for. A browser render outside `#loading` shows nothing
   * until they settle (`async-data.md`, Promises in markup), so the buttons are not there yet.
   */
  private waiting = new Set<number>();

  /** False while the first render waits for its loads. */
  ready = false;

  constructor(
    private readonly spec: Spec,
    /** The server render waits for its loads, so a resumed page starts with their values. */
    settledStart: boolean,
  ) {
    for (const [index, expression] of spec.expressions.entries()) {
      this.update(index, expression, settledStart);
    }
    this.ready = this.waiting.size === 0;
  }

  private update(index: number, expression: Expression, instant = false): void {
    const value = evaluate(expression, index, this.signals[expression.sig]);
    if (value.sync !== undefined) {
      this.shown[index] = value.sync;
      this.latest[index] = -++this.sync;
      return;
    }
    this.latest[index] = value.load!;
    if (instant) {
      this.shown[index] = `v${value.load}`;
    } else {
      this.started.push(value.load!);
      if (!this.ready) {
        this.waiting.add(value.load!);
      }
    }
  }

  click(sig: 'a' | 'b'): void {
    this.signals[sig]++;
    for (const [index, expression] of this.spec.expressions.entries()) {
      if (expression.sig === sig) {
        this.update(index, expression);
      }
    }
  }

  /** A load settles: it writes only when it is the latest value of its expression. */
  settle(id: number): void {
    this.waiting.delete(id);
    this.ready = this.waiting.size === 0;
    const index = Math.floor(id / 10);
    if (this.latest[index] === id) {
      this.shown[index] = `v${id}`;
    }
  }

  /** The text of the expressions as the page shows them. */
  view(): string {
    if (!this.ready) {
      return 'hidden';
    }
    const parts: string[] = [];
    for (const [index, expression] of this.spec.expressions.entries()) {
      const shown = this.shown[index];
      if (expression.place === 'text') {
        parts.push(`e${index}=${shown ?? ''}`);
      } else {
        parts.push(`e${index}=${shown === undefined ? '(none)' : shown}`);
      }
    }
    return parts.join('|');
  }
}

function actual(root: Element, spec: Spec): string {
  if (root.querySelector('main') === null) {
    return 'hidden';
  }
  const parts: string[] = [];
  for (const [index, expression] of spec.expressions.entries()) {
    const element = root.querySelector(`.e${index}`);
    if (element === null) {
      parts.push(`e${index}=(missing)`);
    } else if (expression.place === 'text') {
      parts.push(`e${index}=${element.textContent}`);
    } else {
      parts.push(`e${index}=${element.getAttribute('title') ?? '(none)'}`);
    }
  }
  return parts.join('|');
}

/** The loads that a render started and the test has not settled. */
interface Pending {
  id: number;
  done: (value: { name: string }) => void;
}

async function runPhase(
  spec: Spec,
  source: string,
  root: () => Element,
  click: (name: string) => void,
  model: Model,
  label: string,
): Promise<void> {
  const settledIds = new Set<unknown>();
  const pending = (): Pending[] => gate().loads.filter((load) => !settledIds.has(load));
  const compare = async (when: string): Promise<void> => {
    const want = model.view();
    // The loads start when the code of the handler has loaded, so the page may be late.
    await settled(() => String(gate().loads.length), String(model.started.length));
    const got = await settled(() => actual(root(), spec), want);
    expect(got, describeCase(source, [`${label} ${when}`])).toBe(want);
    // The page starts the loads that the model counts, in order, and no other.
    expect(
      gate().loads.map((load) => load.id),
      describeCase(source, [`${label} ${when}: loads started`]),
    ).toEqual(model.started);
  };
  await compare('at the start');
  let step = 0;
  for (const command of spec.commands) {
    step++;
    if (command.kind === 'click') {
      // The buttons are in the component, which a browser render shows once its loads settled.
      if (!model.ready) {
        continue;
      }
      model.click(command.sig);
      click(`inc${command.sig}`);
    } else {
      const open = pending();
      if (open.length === 0) {
        continue;
      }
      const load = open[command.pick % open.length]!;
      settledIds.add(load);
      model.settle(load.id);
      load.done({ name: `v${load.id}` });
    }
    await compare(`after step ${step} (${JSON.stringify(command)})`);
  }
  // Every load settles at the end, in start order.
  for (const load of pending()) {
    settledIds.add(load);
    model.settle(load.id);
    load.done({ name: `v${load.id}` });
  }
  await compare('after all loads settled');
}

async function runCase(spec: Spec): Promise<void> {
  const source = printSource(spec);
  const page = await openPage('promises', source, '', {}, { show: false });
  try {
    const resumed = (): Element => document.querySelector('.srv')!;
    const browser = (): Element => document.querySelector('.cli')!;
    // The server render shows the settled values, before the loader runs.
    const first = new Model(spec, true);
    expect(actual(new DOMParser().parseFromString(page.opened.html, 'text/html').body, spec)).toBe(
      first.view(),
    );
    // The resumed page: the browser starts no load until a signal changes.
    resetGate('manual');
    await runPhase(
      spec,
      source,
      resumed,
      (name) => page.views.click('resume', name),
      first,
      'resume',
    );
    // The browser render: its first loads are pending.
    resetGate('manual');
    const second = new Model(spec, false);
    document.querySelector<HTMLElement>('.show')!.click();
    await runPhase(
      spec,
      source,
      browser,
      (name) => page.views.click('browser', name),
      second,
      'browser',
    );
  } finally {
    page.finish();
  }
}

describe('values that can be promises', { timeout: longTest }, () => {
  it('writes a sync value at once, a promise when it settles and the latest of several', async () => {
    await assertProperty(arbitrarySpec, runCase, { runs: pageRuns() });
  });
});
