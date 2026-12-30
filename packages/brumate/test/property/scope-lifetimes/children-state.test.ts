// @vitest-environment happy-dom
/**
 * The export of children that end in a `#portal` covers the body only when the body reads values
 * that the browser has without it. So the body adds nothing to the page state or the client entry.
 */
import { afterAll, afterEach, expect, it } from 'vitest';
import { analyzeProject, compile } from '../../../src/index.ts';
import { errors, open } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle } from '../support/idle.ts';
import { prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';

function inner(body: string, script: string): string {
  return `<script>
  import { $props, $signal } from 'brumate/signals';
  import Host from './Host.brm';
${script}
  let count = $signal(0);
</script>

<button class="change" onClick=(() => count++)>{count}</button>
<Host><em>{count}</em> #portal { <i class="v">${body}</i> }</Host>
`;
}

/** A body that reads a value that only it reads, and the script that declares the value. */
const unsent: [string, string, string][] = [
  [
    'an instance of a class',
    '{user.name}',
    "  import { User } from './user.ts';\n  const user = new User();",
  ],
  [
    'an object with a method',
    '{user.name}',
    "  const user = {\n    name: 'HELD',\n    greet() {\n      return this.name;\n    },\n  };",
  ],
  ['a plain object', '{user.name}', "  const user = { name: 'HELD' };"],
  ['a prop of the props object', '{props.x}', '  const props = $props<{ x: string }>();'],
];

const page = `<script>\n  import Inner from './Inner.brm';\n</script>\n\n<Inner x="HELD" />\n`;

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

async function openPage(source: string): Promise<void> {
  const entry = prepareFiles('state', {
    'Page.brm': page,
    'Host.brm': `<script>
  import { $props } from 'brumate/signals';
  const { children } = $props<{ children?: unknown }>();
</script>

{children}
`,
    'Inner.brm': source,
    'Box.brm': `<script>
  import { $props, $signal } from 'brumate/signals';
  const { children } = $props<{ children?: unknown }>();
  let open = $signal(false);
</script>

<button class="open" onClick=(() => (open = !open))>Open</button>
#if (open) {
  <div>{children}</div>
}
`,
    'user.ts': "export class User {\n  name = 'HELD';\n}\n",
  });
  prepared.push(entry);
  opened = await open(entry, {});
  await idle();
}

/** The page state of the server page. */
function readState(): string {
  let state = '';
  for (const script of document.querySelectorAll('script[b-state]')) {
    state += script.textContent;
  }
  return state;
}

for (const [name, body, script] of unsent) {
  it(`adds nothing to the page for ${name} that only the body reads`, async () => {
    const source = inner(body, script);
    // The page passes a constant, so the props of the component never change.
    const liveProps = analyzeProject(
      new Map([
        ['Page.brm', page],
        ['Inner.brm', source],
      ]),
    ).get('Inner.brm');
    const { server, client } = compile(source, { filename: 'Inner.brm', liveProps });
    expect(server).toContain('$$ctx.slots($$s1, [count], ["count"]);');
    expect(client).toMatch(/export const props = \{\s*\};/);
    await openPage(source);
    expect(readState()).not.toBe('');
    expect(readState()).not.toContain('HELD');
    expect(errors).toEqual([]);
  });
}

it('shows the current value of a signal that a handler writes on a server page', async () => {
  await openPage(
    `<script>
  import { $signal } from 'brumate/signals';
  import Box from './Box.brm';
  let count = $signal(0);
</script>

<button class="change" onClick=(() => count++)>{count}</button>
<Box><em>first</em> #portal { <i class="v">{count}</i> }</Box>
`,
  );
  for (const name of ['change', 'open']) {
    document.querySelector<HTMLElement>(`.${name}`)!.click();
    await idle();
  }
  expect(document.querySelector('.v')?.textContent).toBe('1');
  expect(errors).toEqual([]);
});
