// @vitest-environment happy-dom
/**
 * A render of children reads the values of that time: the variables that the closure reads are
 * brought up to date from their slots.
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { errors, open } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle } from '../support/idle.ts';
import { prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';

/** Inserts its children when its button opens it, as often as `times` says. */
function host(children = '<div class="host">{children}</div>', script = ''): string {
  return `<script>
  import { $props, $signal } from 'brumate/signals';

  const { children } = $props<{ children?: unknown }>();
  let open = $signal(false);
${script}
</script>

<button class="open" onClick=(() => (open = !open))>Open</button>
#if (open) {
  ${children}
}
`;
}

const page = `<script>
  import { $props, $signal } from 'brumate/signals';
  import Inner from './Inner.brm';

  const { startShow } = $props<{ startShow: boolean }>();
  let show = $signal(startShow);
  let n = $signal(0);
</script>

<button class="up" onClick=(() => n++)>Up</button>
<button class="toggle" onClick=(() => (show = !show))>Show</button>
#if (show) {
  <Inner n=(n) />
}
`;

interface Case {
  script?: string;
  /** The children of `<Host>`. `v` holds what they show. */
  children: string;
  /** Markup after the component, such as templates. */
  extra?: string;
  /** What the children show after `count` changes to a number. */
  shows?: (count: number) => string;
}

function inner({ script = '', children, extra = '' }: Case, around = ''): string {
  return `<script>
  import { $memo, $props, $signal } from 'brumate/signals';
  import Host from './Host.brm';
  import Middle from './Middle.brm';

  const props = $props<{ n: number }>();
  let count = $signal(0);
${script}
</script>

<button class="change" onClick=(() => count++)>{count}</button>
${around || `<Host>${children}</Host>`}
${extra}`;
}

const value = (read: string) => `<i class="v">${read}</i>`;

const cases: [string, Case][] = [
  ['a signal', { children: value('{count}') }],
  [
    'a memo',
    {
      script: '  const double = $memo(count * 2);',
      children: value('{double}'),
      shows: (c) => `${c * 2}`,
    },
  ],
  [
    'a memo of a memo',
    {
      script: '  const double = $memo(count * 2);\n  const more = $memo(double + 1);',
      children: value('{more}'),
      shows: (c) => `${c * 2 + 1}`,
    },
  ],
  [
    'a destructured signal value',
    {
      script: '  const pair = $memo([count, count + 1]);\n  const [a, b] = pair;',
      children: value('{pair[0]}{pair[1]}'),
      shows: (c) => `${c}${c + 1}`,
    },
  ],
  [
    'a let that a handler writes',
    {
      script: "  let text = $signal('a');",
      children: value('{count}{text}'),
      shows: (c) => `${c}a`,
    },
  ],
  [
    'a signal that only $produce writes',
    {
      script: `  import { $produce } from 'brumate/signals';
  let box = $signal({ n: 0 });
  function step() {
    $produce(box, (draft) => {
      draft.n = count;
    });
  }`,
      children: value('{box.n}{count}'),
      shows: (c) => `0${c}`,
    },
  ],
  [
    'a function',
    { script: '  function read() {\n    return count;\n  }', children: value('{read()}') },
  ],
  [
    'a function that calls a function',
    {
      script:
        '  function read() {\n    return count;\n  }\n  function twice() {\n    return read() * 2;\n  }',
      children: value('{twice()}'),
      shows: (c) => `${c * 2}`,
    },
  ],
  ['a template', { children: '{row()}', extra: `#template row() {\n  ${value('{count}')}\n}\n` }],
  [
    'a template with a parameter',
    { children: '{row(count)}', extra: `#template row(x: number) {\n  ${value('{x}')}\n}\n` },
  ],
  [
    'a template that calls a function',
    {
      script: '  function read() {\n    return count;\n  }',
      children: '{row()}',
      extra: `#template row() {\n  ${value('{read()}')}\n}\n`,
    },
  ],
  ['a block in the children', { children: `#if (count >= 0) { ${value('{count}')} }` }],
  [
    'a block script in the children',
    {
      children: `#if (count >= 0) {\n  <script>\n    const next = $memo(count + 1);\n  </script>\n  ${value('{next}')}\n}`,
      shows: (c) => `${c + 1}`,
    },
  ],
  ['a list in the children', { children: `#for (x of [count]) { ${value('{x}')} }` }],
  ['a portal at the end', { children: `<s></s> #portal { ${value('{count}')} }` }],
  ['a key at the end', { children: `<s></s> #key (1) { ${value('{count}')} }` }],
];

/** Where the component that wrote the children is. */
const holders: [string, (c: Case) => string][] = [
  ['at the top', (c) => inner(c)],
  ['through two components', (c) => inner(c, `<Middle>${c.children}</Middle>`)],
  ['in a list item', (c) => inner(c, `#for (item of ['x']) { <Host>${c.children}</Host> }`)],
  ['in a block', (c) => inner(c, `#if (props.n >= 0) { <div><Host>${c.children}</Host></div> }`)],
  [
    'in a dynamic tag',
    (c) =>
      inner({ ...c, script: `${c.script ?? ''}\n  const Tag = Host;` }, `<{Tag}>${c.children}</>`),
  ],
];

const hosts: [string, string][] = [
  ['once', host()],
  ['twice at once', host('<div class="host">{children}{children}</div>')],
  [
    'by a handler',
    `<script>
  import { $props, $signal } from 'brumate/signals';

  const { children } = $props<{ children?: unknown }>();
  let copy = $signal<unknown>(undefined);
</script>

<button class="open" onClick=(() => (copy = copy ? undefined : children))>Open</button>
<div class="host">{copy}</div>
`,
  ],
];

const prepared: Prepared[] = [];
let opened: Opened | undefined;

afterAll(() => {
  for (const entry of prepared) {
    releaseFiles(entry);
  }
});

afterEach(() => {
  opened?.stop();
  opened = undefined;
  resetGlobals();
});

async function click(name: string): Promise<void> {
  document.querySelector<HTMLElement>(`.${name}`)!.click();
  await idle();
}

function shown(): string[] {
  const found: string[] = [];
  for (const element of document.querySelectorAll('.v')) {
    found.push(element.textContent!);
  }
  return found;
}

async function openPage(source: string, inserts: string, rendered: boolean): Promise<void> {
  const entry = prepareFiles('fresh', {
    'Page.brm': page,
    'Host.brm': inserts,
    'Middle.brm': `<script>
  import { $props } from 'brumate/signals';
  import Host from './Host.brm';

  const { children } = $props<{ children?: unknown }>();
</script>

<Host>{children}</Host>
`,
    'Inner.brm': source,
  });
  prepared.push(entry);
  opened = await open(entry, { startShow: rendered });
  await idle();
  if (!rendered) {
    await click('toggle');
  }
}

/**
 * Inserts the children, changes the value while they are out and again while they show, then
 * inserts them once more. Each time they show the value of then.
 */
async function expectFresh(
  source: string,
  inserts: string,
  rendered: boolean,
  shows: (count: number) => string = String,
  twice = false,
): Promise<void> {
  await openPage(source, inserts, rendered);
  function expectShows(count: number): void {
    const values = shown();
    expect(values.length).toBeGreaterThan(0);
    expect(values).toEqual(values.map(() => shows(count)));
  }
  await click('open');
  expectShows(0);
  await click('open');
  await click('change');
  await click('open');
  expectShows(1);
  await click('change');
  // A write reaches one copy of children that show twice, so only the next insert shows both.
  if (!twice) {
    expectShows(2);
  }
  await click('open');
  await click('open');
  expectShows(2);
  expect(errors).toEqual([]);
}

describe('children in a render of the browser', { timeout: 30_000 }, () => {
  for (const [name, entry] of cases) {
    for (const [where, place] of holders) {
      // oxlint-disable-next-line vitest/expect-expect -- `expectFresh` asserts.
      it(`show the current value: ${name}, ${where}`, async () => {
        await expectFresh(place(entry), host(), false, entry.shows);
      });
    }
    for (const [how, inserts] of hosts.slice(1)) {
      // oxlint-disable-next-line vitest/expect-expect -- `expectFresh` asserts.
      it(`show the current value: ${name}, inserted ${how}`, async () => {
        await expectFresh(inner(entry), inserts, false, entry.shows, how === 'twice at once');
      });
    }
  }
});

// A server page runs the export of the children, which reads the state.
describe('children of a server page', { timeout: 30_000 }, () => {
  for (const [name, entry] of cases) {
    // oxlint-disable-next-line vitest/expect-expect -- `expectFresh` asserts.
    it(`show the current value: ${name}`, async () => {
      await expectFresh(inner(entry), host(), true, entry.shows);
    });
  }
});
