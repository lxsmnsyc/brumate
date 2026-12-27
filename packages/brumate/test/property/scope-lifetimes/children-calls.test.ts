// @vitest-environment happy-dom
/**
 * Children that call functions and `#template`s, which a component removes and inserts again.
 * They pass their export when each name that they reach has a value that the export can read.
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { errors, open } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle } from '../support/idle.ts';
import { prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';

/** A component that inserts its children when its button opens it. */
const host = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { children } = $props<{ children?: unknown }>();
  let open = $signal(false);
</script>

<button class="open" onClick=(() => (open = !open))>Open</button>
#if (open) {
  <div class="host">{children}</div>
}
`;

const page = `<script>
  import { $props, $signal } from 'brumate/signals';
  import Inner from './Inner.brm';

  const { startShow } = $props<{ startShow: boolean }>();
  let show = $signal(startShow);
  let n = $signal(0);
</script>

<button class="toggle" onClick=(() => (show = !show))>Show</button>
<button class="change" onClick=(() => n++)>{n}</button>
#if (show) {
  <Inner n=(n) />
}
`;

/** Where the children put what they call: an element, or a block that ends them. */
const shapes: [string, (read: string) => string][] = [
  ['in an element', (read) => `<b>${read}</b>`],
  ['in an element after a value', (read) => `<em>{count}</em> <b>${read}</b>`],
  ['in a #portal at the end', (read) => `<em>{count}</em> #portal { ${read} }`],
  ['in a #key at the end', (read) => `<em>{count}</em> #key (no) { ${read} }`],
];

/** The component with the children. `count` follows the button of the page. */
function inner(children: string, script = '', extra = ''): string {
  return `<script>
  import { $bind, $memo, $props, $signal } from 'brumate/signals';
  import { prevent } from 'brumate/events';
  import Host from './Host.brm';

  const { n } = $props<{ n: number }>();
  const count = $memo(n);
  const no = false;
${script}
</script>

<Host><b>first</b> ${children}</Host>
${extra}`;
}

/** A template that shows a value. */
function show(name: string, value: string, params = ''): string {
  return `#template ${name}(${params}) {\n  <i class="v">{${value}}</i>\n}\n`;
}

interface Case {
  name: string;
  read: string;
  script?: string;
  extra?: string;
  /** What `.v` shows for a count. */
  shows?: (count: number) => string;
}

/** Calls that reach only what the export can read, so the children show current values. */
const current: Case[] = [
  { name: 'a template that reads a memo', read: '{row()}', extra: show('row', 'count') },
  { name: 'a template that reads a prop', read: '{row()}', extra: show('row', 'n') },
  {
    name: 'a template that reads a memo of a memo',
    read: '{row()}',
    script: '  const double = $memo(count * 2);',
    extra: show('row', 'double'),
    shows: (count) => String(count * 2),
  },
  {
    name: 'a template that reads an import',
    read: '{row()}',
    script: "  import Label from './Label.brm';",
    extra: '#template row() {\n  <Label /> <i class="v">{count}</i>\n}\n',
  },
  {
    name: 'a template that calls a template',
    read: '{row()}',
    extra: `#template row() {\n  <span>{cell()}</span>\n}\n${show('cell', 'count')}`,
  },
  {
    name: 'a template that calls itself',
    read: '{row(2)}',
    extra: `#template row(depth: number) {
  #if (depth > 0) {
    <span>{row(depth - 1)}</span>
  } #else {
    <i class="v">{count}</i>
  }
}
`,
  },
  {
    name: 'a template with parameters',
    read: "{row(count, 'x')}",
    extra: show('row', 'value + mark', 'value: number, mark: string'),
    shows: (count) => `${count}x`,
  },
  {
    name: 'a template whose parameter has a default value',
    // The children read the memo too: a default value alone gives it no slot.
    read: '{row()}<s>{count}</s>',
    extra: show('row', 'value', 'value: number = count'),
  },
  {
    name: 'a template with a script and a list',
    read: '{row()}',
    extra: `#template row() {
  <script>
    const size = 1;
  </script>
  #for (item of [size]) {
    <i class="v">{count + item - 1}</i>
  }
}
`,
  },
  {
    name: 'a function that reads a memo',
    read: '<i class="v">{read()}</i>',
    script: '  function read() {\n    return count;\n  }',
  },
  {
    name: 'a function that reads a prop',
    read: '<i class="v">{read()}</i>',
    script: '  const read = () => n;',
  },
  {
    name: 'a function that reads an import and a name of the module script',
    read: '<i class="v">{read()}</i>',
    script: '  function read() {\n    return prefix + count;\n  }',
    shows: (count) => `p${count}`,
  },
  {
    // A function that the browser runs gives the values that it reads slots.
    name: 'a function that reads a const',
    read: '<i class="v">{read()}</i>',
    script: "  const a = 'A';\n  function read() {\n    return a;\n  }",
    shows: () => 'A',
  },
  {
    name: 'a function that calls a function',
    read: '<i class="v">{read()}</i>',
    script:
      '  function read() {\n    return next();\n  }\n  function next() {\n    return count;\n  }',
  },
  {
    name: 'a function that calls itself',
    read: '<i class="v">{read(2)}</i>',
    script:
      '  function read(depth: number): number {\n    return depth > 0 ? read(depth - 1) : count;\n  }',
  },
  {
    name: 'a function with parameters',
    read: '<i class="v">{read(1)}</i>',
    script: '  function read(add: number) {\n    return count + add;\n  }',
    shows: (count) => String(count + 1),
  },
  {
    name: 'a template that calls a function',
    read: '{row()}',
    script: '  function read() {\n    return count;\n  }',
    extra: show('row', 'read()'),
  },
  {
    name: 'a function that gets a template as a value',
    read: '{call(row)}',
    script: '  function call(item: typeof row) {\n    return item();\n  }',
    extra: show('row', 'count'),
  },
  {
    name: 'a computed attribute',
    read: '<i class="v" [(\'data-\' + count)]="x">{count}</i>',
  },
  {
    name: 'ref',
    read: '<i class="v" ref=$bind(element)>{count}</i>',
    script: '  let element = $signal<Element | null>(null);',
  },
  {
    name: 'ref in a template',
    read: '{row()}',
    script: '  let element = $signal<Element | null>(null);',
    extra: '#template row() {\n  <i class="v" ref=$bind(element)>{count}</i>\n}\n',
  },
];

/** Handlers that write a signal, from a button of the children. */
const writes: [string, string, string, string][] = [
  ['an arrow that writes', '<button class="inc" onClick=(() => extra++)>+</button>', '', ''],
  [
    'an arrow that calls a function',
    '<button class="inc" onClick=(() => bump())>+</button>',
    '  function bump() {\n    extra++;\n  }',
    '',
  ],
  [
    'a function',
    '<button class="inc" onClick=bump>+</button>',
    '  function bump() {\n    extra++;\n  }',
    '',
  ],
  [
    'a function in a wrapper',
    '<button class="inc" onClick=prevent(bump)>+</button>',
    '  function bump() {\n    extra++;\n  }',
    '',
  ],
  [
    'a template with an arrow',
    '{row()}',
    '',
    '#template row() {\n  <button class="inc" onClick=(() => extra++)>+</button>\n}\n',
  ],
  [
    'a template with a function',
    '{row()}',
    '  function bump() {\n    extra++;\n  }',
    '#template row() {\n  <button class="inc" onClick=bump>+</button>\n}\n',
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

/** Clicks a button, and waits for the page. */
async function click(name: string): Promise<void> {
  document.querySelector<HTMLElement>(`.${name}`)!.click();
  await idle();
}

/** What `.v` shows. */
function shown(): (string | null)[] {
  const found: (string | null)[] = [];
  for (const element of document.querySelectorAll('.v')) {
    found.push(element.textContent);
  }
  return found;
}

/** Renders the page and shows the component, from the server or in the browser. */
async function openPage(source: string, rendered: boolean): Promise<void> {
  const entry = prepareFiles('calls', {
    'Page.brm': page,
    'Host.brm': host,
    'Inner.brm': source.replace(
      '<script>',
      '<script module>\n  const prefix = "p";\n</script>\n<script>',
    ),
    'Label.brm': '<s>label</s>\n',
  });
  prepared.push(entry);
  opened = await open(entry, { startShow: rendered });
  await idle();
  if (!rendered) {
    await click('toggle');
  }
}

/** Opens the children, closes them, changes the count and opens them again. */
async function reopen(source: string, rendered: boolean): Promise<void> {
  await openPage(source, rendered);
  await click('open');
  await click('open');
  await click('change');
  await click('open');
}

const places: [string, boolean][] = [
  ['on a server page', true],
  ['in a block of the browser', false],
];

// A server page calls the export. Its code ends before the body of a `#portal` or `#key` at the end
// that reads a value that the browser does not have already, so these fail there.
const unsent = new Set([
  'a template that reads an import',
  'a function that reads a const',
  'a function that gets a template as a value',
]);

describe('children that call what the export can read', { timeout: 30_000 }, () => {
  for (const { name, read, script, extra, shows = String } of current) {
    for (const [shape, place] of shapes) {
      for (const [from, rendered] of places) {
        const fails = rendered && unsent.has(name) && shape.includes('at the end');
        it(`show the current value: ${name}, ${shape}, ${from}`, { fails }, async () => {
          await reopen(inner(place(read), script, extra), rendered);
          expect(shown()).toEqual([shows(1)]);
          expect(errors).toEqual([]);
        });
      }
    }
  }

  for (const [name, button, script, extra] of writes) {
    for (const [shape, place] of shapes) {
      for (const [from, rendered] of places) {
        it(`write a signal: ${name}, ${shape}, ${from}`, async () => {
          const children = `${place(button)} <i class="v">{extra}</i>`;
          const state = `  let extra = $signal(0);\n${script}`;
          await reopen(inner(children, state, extra), rendered);
          await click('inc');
          expect(shown()).toEqual(['1']);
          expect(errors).toEqual([]);
        });
      }
    }
  }
});

/** A `$bind` in the children, in markup and in a template. */
const bound: [string, string, string][] = [
  ['in markup', '<input class="b" aria-label="Text" value=$bind(text) />', ''],
  [
    'in a template',
    '{row()}',
    '#template row() {\n  <input class="b" aria-label="Text" value=$bind(text) />\n}\n',
  ],
];

describe('children with a binding', { timeout: 30_000 }, () => {
  for (const [name, input, extra] of bound) {
    for (const [shape, place] of shapes) {
      for (const [from, rendered] of places) {
        it(`bind an input ${name}, ${shape}, ${from}`, async () => {
          const children = `${place(input)} <i class="v">{text}</i>`;
          await reopen(inner(children, "  let text = $signal('a');", extra), rendered);
          const element = document.querySelector<HTMLInputElement>('.b')!;
          expect(element.value).toBe('a');
          element.value = 'typed';
          element.dispatchEvent(new Event('input', { bubbles: true }));
          await idle();
          expect(shown()).toEqual(['typed']);
          expect(errors).toEqual([]);
        });
      }
    }
  }
});

/** Calls that reach a value that the page state does not hold. */
const unreadable: Case[] = [
  {
    name: 'a template that reads a const',
    read: '{row()}',
    script: "  const a = 'A';",
    extra: show('row', 'a'),
  },
  {
    name: 'a template whose parameter defaults to a const',
    read: '{row()}',
    script: "  const a = 'A';",
    extra: show('row', 'value', 'value: string = a'),
  },
];

describe('children that call what reads a const', { timeout: 30_000 }, () => {
  for (const { name, read, script, extra } of unreadable) {
    for (const [shape, place] of shapes) {
      it(`show it in a block of the browser: ${name}, ${shape}`, async () => {
        await reopen(inner(place(read), script, extra), false);
        expect(shown()).toEqual(['A']);
        expect(errors).toEqual([]);
      });

      // The server page always calls the export, which reads the value from the state.
      it.fails(`show it on a server page: ${name}, ${shape}`, async () => {
        await reopen(inner(place(read), script, extra), true);
        expect(errors).toEqual([]);
      });
    }
  }

  // A function is module code, and only a render declares a template.
  for (const [shape, place] of shapes) {
    const source = inner(
      place('{pick()}'),
      '  function pick() {\n    return row();\n  }',
      show('row', 'count'),
    );

    it(`renders a function that calls a template in a block of the browser, ${shape}`, async () => {
      await reopen(source, false);
      expect(shown()).toHaveLength(1);
      expect(errors).toEqual([]);
    });

    it.fails(`renders a function that calls a template on a server page, ${shape}`, async () => {
      await reopen(source, true);
      expect(errors).toEqual([]);
    });
  }

  // The export does not declare a function of a block script in the children or in a template.
  const scoped =
    '<script>\n    function read() {\n      return count;\n    }\n  </script>\n  <i class="v">{read()}</i>';
  const local: [string, string, string][] = [
    ['a block in the children', `<div>#if (!no) {\n  ${scoped}\n}</div>`, ''],
    ['a template', '{row()}', `#template row() {\n  ${scoped}\n}\n`],
  ];
  for (const [name, read, extra] of local) {
    for (const [shape, place] of shapes) {
      it(`renders a function of the script of ${name} in a block of the browser, ${shape}`, async () => {
        await reopen(inner(place(read), '', extra), false);
        expect(shown()).toHaveLength(1);
        expect(errors).toEqual([]);
      });
    }
  }

  // The item of an outer list, which only a template reads.
  for (const [from, rendered] of places) {
    const source = inner('', "  const items = ['A'];", show('row', 'item', 'item: string')).replace(
      /<Host>.*<\/Host>/,
      '#for (item of items) { <Host><em>{count}</em> #portal { {row(item)} }</Host> }',
    );
    it(
      `show the item of an outer list that a template takes, ${from}`,
      { fails: rendered },
      async () => {
        await reopen(source, rendered);
        expect(shown()).toEqual(['A']);
        expect(errors).toEqual([]);
      },
    );
  }
});
