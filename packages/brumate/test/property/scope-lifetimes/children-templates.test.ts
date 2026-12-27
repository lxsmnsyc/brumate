// @vitest-environment happy-dom
/**
 * Children that call a `#template`, inserted after the render that wrote them. The browser keeps
 * the closure of the render for children that reach a value that the state does not hold.
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { compile } from '../../../src/index.ts';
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
</script>

<button class="toggle" onClick=(() => (show = !show))>Show</button>
#if (show) {
  <Inner label="A" />
}
`;

const cases: [string, string][] = [
  [
    'a const of the script',
    `<script>
  import Host from './Host.brm';

  const a = 'A';
</script>

<Host><b>{row()}</b></Host>
#template row() {
  <i>{a}</i>
}
`,
  ],
  [
    'a prop',
    `<script>
  import { $props } from 'brumate/signals';
  import Host from './Host.brm';

  const { label } = $props<{ label: string }>();
</script>

<Host><b>{row()}</b></Host>
#template row() {
  <i>{label}</i>
}
`,
  ],
  [
    'a function of the script',
    `<script>
  import Host from './Host.brm';

  function read(): string {
    return 'A';
  }
</script>

<Host><b>{row()}</b></Host>
#template row() {
  <i>{read()}</i>
}
`,
  ],
  [
    'a const, through another template',
    `<script>
  import Host from './Host.brm';

  const a = 'A';
</script>

<Host><b>{row()}</b></Host>
#template row() {
  <span>{cell()}</span>
}
#template cell() {
  <i>{a}</i>
}
`,
  ],
];

/** A template that reads a signal, which the state holds. */
const signalInner = `<script>
  import { $signal } from 'brumate/signals';
  import Host from './Host.brm';

  let a = $signal('A');
</script>

<button class="change" onClick=(() => (a = 'B'))>Change</button>
<Host><b>{row()}</b></Host>
#template row() {
  <i>{a}</i>
}
`;

/** A component whose children call a function of its script, which reaches a template. */
function throughFunction(value: string, script: string, template = 'row'): string {
  return `<script>
  import { $signal } from 'brumate/signals';
  import Host from './Host.brm';

  ${value}
  let count = $signal(0);
  ${script}
</script>

<Host><b>{pick()}{count}</b></Host>
#template ${template}() {
  <i>{a}</i>
}
`;
}

/** Ways for a function to reach a template. */
const functions: [string, string][] = [
  ['a function', 'function pick() {\n    return row();\n  }'],
  [
    'a function that calls a function',
    'function pick() {\n    return next();\n  }\n  function next() {\n    return row();\n  }',
  ],
  [
    'a function that gets the template as a value',
    'function call(item: typeof row) {\n    return item();\n  }\n  function pick() {\n    return call(row);\n  }',
  ],
  ['an arrow function in a const', 'const pick = () => row();'],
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

/** Renders the page with the component, opens the children, and checks what they show. */
async function expectShown(inner: string, rendered: boolean): Promise<void> {
  const entry = prepareFiles('templates', {
    'Page.brm': page,
    'Host.brm': host,
    'Inner.brm': inner,
  });
  prepared.push(entry);
  opened = await open(entry, { startShow: rendered });
  await idle();
  if (!rendered) {
    await click('toggle');
  }
  await click('open');
  expect(document.querySelector('.host i')?.textContent).toBe('A');
  expect(errors).toEqual([]);
}

describe('children that call a template', { timeout: 30_000 }, () => {
  for (const [name, inner] of cases) {
    // oxlint-disable-next-line vitest/expect-expect -- `expectShown` asserts.
    it(`show ${name}, in a block the browser opened`, async () => {
      await expectShown(inner, false);
    });

    // The server renders these children again with their export, which reads the value from the
    // state. The state does not hold it.
    // oxlint-disable-next-line vitest/expect-expect -- `expectShown` asserts.
    it.fails(`show ${name}, on a page the server rendered`, async () => {
      await expectShown(inner, true);
    });
  }

  for (const rendered of [true, false]) {
    // oxlint-disable-next-line vitest/expect-expect -- `expectShown` asserts.
    it(`show a signal, rendered: ${rendered}`, async () => {
      await expectShown(signalInner, rendered);
    });
  }

  for (const [name, script] of functions) {
    for (const [value, declaration] of [
      ['a const', "const a = 'A';"],
      ['a signal', "let a = $signal('A');"],
    ]) {
      // oxlint-disable-next-line vitest/expect-expect -- `expectShown` asserts.
      it(`show ${value} through ${name}, in a block the browser opened`, async () => {
        await expectShown(throughFunction(declaration!, script), false);
      });
    }
  }

  // oxlint-disable-next-line vitest/expect-expect -- `expectShown` asserts.
  it('show a template that the children pass to a function', async () => {
    await expectShown(
      `<script>
  import Host from './Host.brm';

  const a = 'A';
  function call(item: typeof row) {
    return item();
  }
</script>

<Host><b>{call(row)}</b></Host>
#template row() {
  <i>{a}</i>
}
`,
      false,
    );
  });

  // Objects that a template reads a field of. The page state does not get them.
  for (const [name, value, read] of [
    ['a function', '{ text: "A", run: () => 1 }', 'item.text'],
    ['a RegExp', '{ text: "A", pattern: /a/ }', 'item.text'],
    ['a class instance', 'new (class Item { text = "A"; })()', 'item.text'],
  ]) {
    const inner = `<script>
  import Host from './Host.brm';

  const item = ${value};
</script>

<Host><b>{row()}</b></Host>
#template row() {
  <i>{${read}}</i>
}
`;
    it(`renders a template that reads an object with ${name} on the server`, async () => {
      const entry = prepareFiles('objects', {
        'Page.brm': page,
        'Host.brm': host,
        'Inner.brm': inner,
      });
      prepared.push(entry);
      opened = await open(entry, { startShow: true });
      expect(opened.html).toContain('class="open"');
      expect(errors).toEqual([]);
    });

    // oxlint-disable-next-line vitest/expect-expect -- `expectShown` asserts.
    it(`shows a template that reads an object with ${name} in the browser`, async () => {
      await expectShown(inner, false);
    });
  }
});

/** The compiled component with a const of its script and the children. */
function compileInner(children: string, body = ''): ReturnType<typeof compile> {
  const source = `<script>
  import { $signal } from 'brumate/signals';
  import Host from './Host.brm';

  const a = 'A';
  let count = $signal(0);
</script>

<button onClick=(() => count++)>{count}</button>
<Host>${children}</Host>
${body}`;
  return compile(source, { filename: 'Inner.brm' });
}

it('reads the slots again in the children only for a value that has one', () => {
  const template = '#template row() {\n  <i>{a}</i>\n}';
  expect(compileInner('Save').render).not.toContain('$$b.latest');
  expect(compileInner('<b>Save</b>').render).not.toContain('$$b.latest');
  expect(compileInner('<b>{a}</b>').render).not.toContain('$$b.latest');
  expect(compileInner('<b>{count}</b>').render).toContain('count = $$b.latest($$s1, 0, count);');
  // The template reads a value that the state does not hold, so the state stays without it.
  const kept = compileInner('<b>{count}{row()}</b>', template);
  expect(kept.render).toContain('count = $$b.latest(');
  expect(kept.render).not.toContain('a = $$b.latest(');
  expect(kept.server).not.toContain('"a"');
});

it('does not read again a context value or a signal that nothing writes', () => {
  const source = `<script>
  import { $getContext, $signal } from 'brumate/signals';
  import Host from './Host.brm';
  import { Theme } from './theme.ts';
  const theme = $getContext(Theme, 'plain');
  let fixed = $signal('a');
  let count = $signal(0);
</script>

<button onClick=(() => count++)>{count} {theme} {fixed}</button>
<Host><b>{theme} {fixed} {count}</b></Host>
`;
  const { render } = compile(source, { filename: 'Inner.brm' });
  expect(render).toContain('count = $$b.latest(');
  expect(render).not.toContain('theme = $$b.latest(');
  expect(render).not.toContain('fixed = $$b.latest(');
});
