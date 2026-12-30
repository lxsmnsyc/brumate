// @vitest-environment happy-dom
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { analyzeProject, compile } from '../src/index.ts';
import { getFeatures, joinFeatures } from '../src/features.ts';
import type { Features } from '../src/features.ts';
import { render } from '../src/runtime/server.ts';

/** A loaded machine can take longer than the second that `waitFor` gives. */
const SLOW = { timeout: 10_000 };

// A `#template` with no state has no scope, so only the call shows that the browser renders it.
// Each page runs with the flags that a build of it gets from its facts.

const output = resolve(import.meta.dirname, '.output/feature-flags-templates');
const file = (name: string): string => pathToFileURL(join(output, name)).href;

const ROW = '#template row() { <b>x</b> }';

/** A page with `open` and `n`, and a button for each. */
function page(markup: string, templates = ROW, script = ''): string {
  return `<script>
  import { $memo, $signal } from 'brumate/signals';
  ${script}
  let open = $signal(true);
  let n = $signal(0);
</script>
<button class="open" onClick=(() => (open = !open))>open</button>
<button class="n" onClick=(() => n++)>n</button>
<main>
  ${markup}
</main>
${templates}
`;
}

const SOURCES: Record<string, string> = {
  'InIf.brm': page(`#if (open) { <div>{row()}</div> }`),
  'InFor.brm': page(`#if (open) { #for (i of [1, 2]) { <div>{row()}</div> } }`),
  'InKey.brm': page(`#key (open) { <div>{row()}</div> }`),
  'InText.brm': page(`<p>{open ? row() : 'no'}</p>`),
  'Twice.brm': page(`#if (open) { <div>{row()}{row()}</div> }`),
  'InList.brm': page(`<p>{open ? [row(), row()] : 'no'}</p>`),
  'Nested.brm': page(
    `#if (open) { <div>{outer()}</div> }`,
    `#template outer() { <u>{row()}</u> }\n${ROW}`,
  ),
  // The body of a memo is a call that the page state sends.
  'InMemo.brm': page(`#if (open) { <div>{made}</div> }`, ROW, `const made = $memo(row());`),
  'Wrap.brm': `<script>
  import { $props, $signal } from 'brumate/signals';
  const { children } = $props();
  let shown = $signal(true);
</script>
<button class="open" onClick=(() => (shown = !shown))>open</button>
<main>#if (shown) { <i>{children}</i> }</main>
`,
  'InChildren.brm': `<script>
  import Wrap from './Wrap.brm';
</script>
<Wrap>{row()}</Wrap>
${ROW}
`,
  'AsProp.brm': `<script>
  import Wrap from './Wrap.brm';
</script>
<Wrap children=(row()) />
${ROW}
`,
  'Badge.brm': `<script>
  import { $props } from 'brumate/signals';
  const { label } = $props();
</script>
<i>{label}</i>
`,
  // It awaits, so only the server renders it, and no code of the browser calls its dynamic tag.
  'Awaits.brm': `<script>
  import { $signal } from 'brumate/signals';
  import Badge from './Badge.brm';
  const Tag = Badge;
  await Promise.resolve();
  let n = $signal(0);
</script>
<button class="n" onClick=(() => n++)>n</button>
<main><{Tag} label=n /></main>
`,
  'Count.brm': `<script>
  import { $effect, $signal } from 'brumate/signals';
  let count = $signal(0);
  // An effect runs from the first change on, and its cleanup when the component goes.
  $effect(() => {
    if (count > 0) {
      window.dispatchEvent(new Event('ran'));
    }
    return () => window.dispatchEvent(new Event('gone'));
  });
</script>
<b onClick=(() => count++)>x</b>
`,
  // A template that only renders a component, whose cleanup runs when the call goes.
  'Holds.brm': page(
    `<p>{open ? held() : 'no'}</p>`,
    `#template held() { <Count /> }`,
    `import Count from './Count.brm';`,
  ),
};

const modules = new Map<string, string>();
const features = new Map<string, Features>();

/** The page and the components that it imports. */
function closure(name: string): string[] {
  const imported = [...SOURCES[name]!.matchAll(/from '\.\/(\w+\.brm)'/g)];
  return [name, ...imported.flatMap((match) => closure(match[1]!))];
}

beforeAll(() => {
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  const liveProps = analyzeProject(new Map(Object.entries(SOURCES)));
  for (const [name, source] of Object.entries(SOURCES)) {
    const result = compile(source, {
      filename: name,
      liveProps: liveProps.get(name),
      path: join(output, name),
    });
    const fix = (code: string): string =>
      code
        .replace(/\.brm\?brumate-render"/g, '.brm.render.ts"')
        .replace(/\.brm\?brumate-client&part=(\w+)"/g, '.brm.client.$1.ts"')
        .replace(/\.brm\?brumate-client"/g, '.brm.client.ts"');
    for (const [part, code] of Object.entries(result.parts)) {
      writeFileSync(join(output, `${name}.client.${part}.ts`), fix(code));
    }
    writeFileSync(join(output, `${name}.ts`), result.server.replace(/\.brm'/g, ".brm.ts'"));
    writeFileSync(join(output, `${name}.client.ts`), fix(result.client));
    writeFileSync(join(output, `${name}.render.ts`), fix(result.render));
    modules.set(result.plan.id, file(`${name}.client.ts`));
    features.set(name, getFeatures(result));
  }
});

let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

/** Renders a page on the server, then resumes it with a core that has only the flags of the page. */
async function open(name: string): Promise<void> {
  const server = await import(file(`${name}.ts`));
  const { html, state } = await render(server.default, {});
  document.body.innerHTML = html + state;
  for (const script of document.body.querySelectorAll('script[b-state]')) {
    Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
    // oxlint-disable-next-line no-eval -- The script is a state record from the server.
    (0, eval)(script.textContent!);
    delete (document as { currentScript?: unknown }).currentScript;
  }
  // The server read the flags with each one on, so the core of the browser loads again.
  vi.resetModules();
  const joined = joinFeatures(closure(`${name}`).map((item) => features.get(item)!));
  for (const [key, value] of Object.entries(joined)) {
    const global = key.replace(/([a-z])([A-Z])/g, '$1_$2').toUpperCase();
    vi.stubGlobal(`__BRUMATE_HAS_${global}__`, value);
  }
  const { start } = await import('../src/runtime/loader.ts');
  stop = start({ load: async (id) => import(modules.get(id)!) });
}

/** The text of `<main>`, without the spaces between elements. */
const shown = (): string => document.querySelector('main')!.textContent!.replaceAll(/\s/g, '');

function click(selector: string): void {
  document.querySelector(selector)!.dispatchEvent(new Event('click', { bubbles: true }));
}

describe('a template with no state, with only the features of the page', () => {
  // The page, what `<main>` shows open, and what it shows after the button closes it.
  it.each([
    ['InIf', 'x', ''],
    ['InFor', 'xx', ''],
    ['InText', 'x', 'no'],
    ['Twice', 'xx', ''],
    ['InList', 'xx', 'no'],
    ['Nested', 'x', ''],
    ['InMemo', 'x', ''],
  ])('%s closes and opens again', async (name, opened, closed) => {
    await open(`${name}.brm`);
    expect(shown()).toBe(opened);
    click('.open');
    await vi.waitFor(() => expect(shown()).toBe(closed), SLOW);
    click('.open');
    await vi.waitFor(() => expect(shown()).toBe(opened), SLOW);
  });

  it('InKey makes its body again', async () => {
    await open('InKey.brm');
    const before = document.querySelector('b');
    click('.open');
    await vi.waitFor(() => expect(document.querySelector('b')).not.toBe(before), SLOW);
    expect(shown()).toBe('x');
  });

  it.each(['InChildren', 'AsProp'])('%s shows again', async (name) => {
    await open(`${name}.brm`);
    click('.open');
    await vi.waitFor(() => expect(shown()).toBe(''), SLOW);
    click('.open');
    await vi.waitFor(() => expect(shown()).toBe('x'), SLOW);
  });

  it('runs the cleanups of a component that only a template renders', async () => {
    let ran = 0;
    let gone = 0;
    const countRuns = (): void => void ran++;
    const countCleanups = (): void => void gone++;
    window.addEventListener('ran', countRuns);
    window.addEventListener('gone', countCleanups);
    await open('Holds.brm');
    // The component that the server rendered, then one that the browser renders.
    for (let pass = 1; pass <= 2; pass++) {
      click('b');
      await vi.waitFor(() => expect(ran).toBe(pass), SLOW);
      click('.open');
      await vi.waitFor(() => expect(shown()).toBe('no'), SLOW);
      expect(gone).toBe(pass);
      click('.open');
      await vi.waitFor(() => expect(shown()).toBe('x'), SLOW);
    }
    window.removeEventListener('ran', countRuns);
    window.removeEventListener('gone', countCleanups);
  });
});

describe('a dynamic tag of a component that awaits, with only the features of the page', () => {
  it('updates the prop of the component that it names', async () => {
    await open('Awaits.brm');
    click('.n');
    await vi.waitFor(() => expect(shown()).toBe('1'), SLOW);
  });
});
