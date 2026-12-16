// @vitest-environment happy-dom
/* oxlint-disable vitest/valid-expect, vitest/expect-expect, vitest/no-conditional-expect, no-nested-ternary, no-shadow, oxc/no-map-spread, unicorn/consistent-function-scoping -- A failed check prints the page source as its message, the helpers hold the checks, and the generators build small trees with shadowed names. */
/* oxlint-disable no-await-in-loop -- The steps of a case run in order, and each waits for the page. */
/**
 * A spread or a condition that never changes is read again when a sibling changes (CMP-12).
 *
 * The component holds one signal `a` that buttons raise, a prop `p` and a rest prop that never
 * change, and a constant `k`. An element writes attributes and spreads in an order, with `class`
 * adding to the others and a later `title` winning. A block holds conditions on `a`, `p` and `k`
 * in any order. The model is the rule of the docs (`components.md`): it folds the attributes of
 * the element in order and takes the first true condition. The server render, the resumed page
 * and the browser render all show the model's markup at the start and after each click.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { describeCase, longTest, openPage, pageRuns, settled } from './support.ts';
import type { Mode } from './support.ts';

interface Attrs {
  class?: string;
  title?: string;
}

type Item =
  | { kind: 'class'; value: string }
  | { kind: 'title'; value: string }
  | { kind: 'classIf'; n: number; yes: string; no: string }
  | { kind: 'titleIf'; n: number; yes: string; no: string }
  /** A computed attribute of a constant, which never changes. */
  | { kind: 'classConst'; n: number; yes: string; no: string }
  | { kind: 'titleConst'; n: number; yes: string; no: string }
  | { kind: 'rest' }
  | { kind: 'spreadConst'; attrs: Attrs }
  | { kind: 'spreadIf'; n: number; yes: Attrs; no: Attrs };

interface Condition {
  /** `a` is the signal. `p` and `k` never change. */
  on: 'a' | 'p' | 'k';
  n: number;
}

interface Spec {
  items: Item[];
  conditions: Condition[];
  /** Whether the block ends in `#else`. */
  otherwise: boolean;
  p: number;
  rest: Attrs;
  clicks: number;
  start: number;
}

const k = 2;

const word = fc.constantFrom('x', 'y', 'z', 'hot', 'cold');
const attrs: fc.Arbitrary<Attrs> = fc.record({ class: word, title: word }, { requiredKeys: [] });

const arbitraryItem: fc.Arbitrary<Item> = fc.oneof(
  word.map((value): Item => ({ kind: 'class', value })),
  word.map((value): Item => ({ kind: 'title', value })),
  fc
    .record({ n: fc.nat({ max: 3 }), yes: word, no: word })
    .map((item): Item => ({ kind: 'classIf', ...item })),
  fc
    .record({ n: fc.nat({ max: 3 }), yes: word, no: word })
    .map((item): Item => ({ kind: 'titleIf', ...item })),
  fc
    .record({ n: fc.nat({ max: 3 }), yes: word, no: word })
    .map((item): Item => ({ kind: 'classConst', ...item })),
  fc
    .record({ n: fc.nat({ max: 3 }), yes: word, no: word })
    .map((item): Item => ({ kind: 'titleConst', ...item })),
  fc.constant<Item>({ kind: 'rest' }),
  attrs.map((value): Item => ({ kind: 'spreadConst', attrs: value })),
  fc
    .record({ n: fc.nat({ max: 3 }), yes: attrs, no: attrs })
    .map((item): Item => ({ kind: 'spreadIf', ...item })),
);

const arbitrarySpec: fc.Arbitrary<Spec> = fc.record({
  // An element writes each attribute by name once. Spreads may repeat.
  items: fc.array(arbitraryItem, { minLength: 1, maxLength: 4 }).filter((items) => {
    const named = items.filter((item) => item.kind.startsWith('class'));
    const titled = items.filter((item) => item.kind.startsWith('title'));
    return named.length <= 1 && titled.length <= 1;
  }),
  conditions: fc.array(fc.record({ on: fc.constantFrom('a', 'p', 'k'), n: fc.nat({ max: 3 }) }), {
    minLength: 1,
    maxLength: 3,
  }),
  otherwise: fc.boolean(),
  p: fc.nat({ max: 3 }),
  rest: attrs,
  clicks: fc.nat({ max: 4 }),
  start: fc.constant(0),
});

function printAttrs(value: Attrs): string {
  const parts: string[] = [];
  if (value.class !== undefined) {
    parts.push(`class: '${value.class}'`);
  }
  if (value.title !== undefined) {
    parts.push(`title: '${value.title}'`);
  }
  return `{ ${parts.join(', ')} }`;
}

function printItem(item: Item): string {
  switch (item.kind) {
    case 'class':
      return `class="${item.value}"`;
    case 'title':
      return `title="${item.value}"`;
    case 'classIf':
      return `class=(a > ${item.n} ? '${item.yes}' : '${item.no}')`;
    case 'titleIf':
      return `title=(a > ${item.n} ? '${item.yes}' : '${item.no}')`;
    case 'classConst':
      return `class=(k > ${item.n} ? '${item.yes}' : '${item.no}')`;
    case 'titleConst':
      return `title=(k > ${item.n} ? '${item.yes}' : '${item.no}')`;
    case 'rest':
      return '{...rest}';
    case 'spreadConst':
      return `{...${printAttrs(item.attrs)}}`;
    case 'spreadIf':
      return `{...(a > ${item.n} ? ${printAttrs(item.yes)} : ${printAttrs(item.no)})}`;
  }
}

function printCondition(condition: Condition): string {
  return `${condition.on} > ${condition.n}`;
}

function printSource(spec: Spec): string {
  const lines = [
    '<script>',
    "  import { $props, $signal } from 'brumate/signals';",
    '',
    '  const { p, ...rest } = $props<{ p: number; class?: string; title?: string }>();',
    '  let a = $signal(0);',
    `  const k = ${k};`,
    '</script>',
    '',
    '<button class="inc" onClick=(() => a++)>Inc</button>',
    '<main>',
    `  <div ${spec.items.map(printItem).join(' ')}>text</div>`,
  ];
  for (const [index, condition] of spec.conditions.entries()) {
    lines.push(`  ${index === 0 ? '#if' : '} #else if'} (${printCondition(condition)}) {`);
    lines.push(`    <p>branch ${index}</p>`);
  }
  if (spec.otherwise) {
    lines.push('  } #else {', '    <p>otherwise</p>');
  }
  lines.push('  }', '</main>', '');
  return lines.join('\n');
}

/** The attributes that the element has: in order, `class` adds and the later others win. */
function fold(spec: Spec, a: number): Attrs {
  const result: Attrs = {};
  const classes: string[] = [];
  function add(value: Attrs): void {
    if (value.class !== undefined) {
      classes.push(value.class);
    }
    if (value.title !== undefined) {
      result.title = value.title;
    }
  }
  for (const item of spec.items) {
    switch (item.kind) {
      case 'class':
        add({ class: item.value });
        break;
      case 'title':
        add({ title: item.value });
        break;
      case 'classIf':
        add({ class: a > item.n ? item.yes : item.no });
        break;
      case 'titleIf':
        add({ title: a > item.n ? item.yes : item.no });
        break;
      case 'classConst':
        add({ class: k > item.n ? item.yes : item.no });
        break;
      case 'titleConst':
        add({ title: k > item.n ? item.yes : item.no });
        break;
      case 'rest':
        add(spec.rest);
        break;
      case 'spreadConst':
        add(item.attrs);
        break;
      case 'spreadIf':
        add(a > item.n ? item.yes : item.no);
        break;
    }
  }
  if (classes.length > 0) {
    // The classes of an element are a set: their order and repeats mean nothing.
    result.class = [...new Set(classes)].toSorted().join(' ');
  }
  return result;
}

function value(spec: Spec, name: Condition['on'], a: number): number {
  return name === 'a' ? a : name === 'p' ? spec.p : k;
}

/** The markup of `main` that the model expects, in the form that `visibleMarkup` prints. */
function expected(spec: Spec, a: number): string {
  const result = fold(spec, a);
  const attributes: string[] = [];
  // `visibleMarkup` sorts the attributes by name.
  if (result.class !== undefined) {
    attributes.push(`class="${result.class}"`);
  }
  if (result.title !== undefined) {
    attributes.push(`title="${result.title}"`);
  }
  const open = attributes.length > 0 ? `<div ${attributes.join(' ')}>` : '<div>';
  let branch = '';
  for (const [index, condition] of spec.conditions.entries()) {
    if (value(spec, condition.on, a) > condition.n) {
      branch = `<p>branch ${index}</p>`;
      break;
    }
  }
  if (branch === '' && spec.otherwise) {
    branch = '<p>otherwise</p>';
  }
  return `${open}text</div>${branch}`.replaceAll('><', '>\n<');
}

function attributesOf(spec: Spec): string {
  const parts = [`p=(${spec.p})`];
  if (spec.rest.class !== undefined) {
    parts.push(`class="${spec.rest.class}"`);
  }
  if (spec.rest.title !== undefined) {
    parts.push(`title="${spec.rest.title}"`);
  }
  return parts.join(' ');
}

/** Sorts the tokens of each `class` attribute, which are a set. */
function sortClasses(markup: string): string {
  return markup.replaceAll(/class="([^"]*)"/g, (_, value: string) => {
    return `class="${[...new Set(value.split(' '))].toSorted().join(' ')}"`;
  });
}

/**
 * True when a computed `title` comes before a spread that can write `title`. The docs say the later
 * one wins, but an update of the attribute writes it over the spread (found, pinned below).
 */
function titleBeforeSpread(spec: Spec): boolean {
  let computed = false;
  for (const item of spec.items) {
    if (item.kind === 'titleIf') {
      computed = true;
    } else if (computed) {
      const writes =
        (item.kind === 'rest' && spec.rest.title !== undefined) ||
        (item.kind === 'spreadConst' && item.attrs.title !== undefined) ||
        (item.kind === 'spreadIf' && (item.yes.title !== undefined || item.no.title !== undefined));
      if (writes) {
        return true;
      }
    }
  }
  return false;
}

/**
 * True when a computed attribute (`class` or `title`, of a signal or of a constant) comes with a
 * spread that changes and can write the same attribute. The update of the spread writes the
 * attribute without the computed one (found, pinned below).
 */
function computedWithSpread(spec: Spec): boolean {
  for (const name of ['class', 'title'] as const) {
    const computed = spec.items.some(
      (item) => item.kind === `${name}If` || item.kind === `${name}Const`,
    );
    const spread = spec.items.some(
      (item) =>
        item.kind === 'spreadIf' && (item.yes[name] !== undefined || item.no[name] !== undefined),
    );
    if (computed && spread) {
      return true;
    }
  }
  return false;
}

const modes: Mode[] = ['server', 'resume', 'browser'];

/** Runs a case: the three renders show the markup of the model at the start and after each click. */
async function runCase(spec: Spec): Promise<void> {
  const source = printSource(spec);
  const page = await openPage('stale', source, attributesOf(spec));
  try {
    let a = spec.start;
    for (let step = 0; step <= spec.clicks; step++) {
      for (const mode of modes) {
        if (mode === 'server' && step > 0) {
          continue;
        }
        const want = expected(spec, a);
        const got = await settled(() => sortClasses(page.views.read(mode)), want);
        expect(got, describeCase(source, [`${mode} after ${step} clicks`])).toBe(want);
      }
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

describe('spreads and conditions that never change', { timeout: longTest }, () => {
  it('shows the markup of the model in every render, at the start and after each click', async () => {
    await assertProperty(
      arbitrarySpec.filter((spec) => !titleBeforeSpread(spec) && !computedWithSpread(spec)),
      runCase,
      { runs: pageRuns() },
    );
  });

  // Found: seed 20261209, shrunk by fast-check. After the click the title is `x` and the model
  // says `z`: the update of the computed `title` writes it over the later `{...rest}`.
  it.fails('lets a spread that comes after a computed title win after an update', async () => {
    await runCase({
      items: [
        { kind: 'titleIf', n: 0, yes: 'x', no: 'x' },
        { kind: 'rest' },
        { kind: 'class', value: 'x' },
      ],
      conditions: [{ on: 'a', n: 0 }],
      otherwise: false,
      p: 0,
      rest: { title: 'z' },
      clicks: 1,
      start: 0,
    });
  });

  // Found: seed 20261209, shrunk by fast-check. After the click the class is `y` and the model
  // says `x y`: both the computed `class` and the spread update on the click, and the update of
  // the spread writes `class` without the attribute.
  it.fails('keeps a computed class when a spread that changes adds a class', async () => {
    await runCase({
      items: [
        { kind: 'classIf', n: 0, yes: 'x', no: 'x' },
        { kind: 'spreadIf', n: 0, yes: { class: 'y' }, no: {} },
      ],
      conditions: [{ on: 'a', n: 0 }],
      otherwise: false,
      p: 0,
      rest: {},
      clicks: 1,
      start: 0,
    });
  });

  // Found: seed 20261209, shrunk by fast-check. A computed class of a constant has no update of
  // its own, and the update of the spread that changes writes `class` without it.
  it.fails('keeps a computed class of a constant when a spread that changes adds a class', async () => {
    await runCase({
      items: [
        { kind: 'spreadIf', n: 0, yes: {}, no: { class: 'x' } },
        { kind: 'classConst', n: 0, yes: 'hot', no: 'x' },
      ],
      conditions: [{ on: 'a', n: 0 }],
      otherwise: false,
      p: 0,
      rest: {},
      clicks: 1,
      start: 0,
    });
  });
});
