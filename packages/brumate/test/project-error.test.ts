import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import type { InlineConfig } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { check } from '../src/check-command.ts';
import { analyzeProjectDefers } from '../src/index.ts';
import { render } from '../src/runtime/server.ts';
import brumate from '../src/vite.ts';

// A syntax error on the first line, which the parser throws.
const broken = '<p>{</p>\n';
// An error of the analysis, which is a diagnostic of the compile.
const twice = '<script>\n  const a = 1;\n  const a = 2;\n</script>\n\n<p>{a}</p>\n';
const fine = '<p>fine</p>\n';

/** A component that renders the components `names`, each inside `wrap`. */
function parent(names: string[], wrap: (tag: string) => string = (tag) => tag): string {
  const imports: string[] = [];
  const tags: string[] = [];
  for (const name of names) {
    imports.push(`  import ${name} from './${name}.brm';`);
    tags.push(wrap(`<${name} />`));
  }
  return `<script>\n${imports.join('\n')}\n</script>\n\n${tags.join('\n')}\n`;
}

/** Writes the files of a project to a directory of its own, and returns the directory. */
function write(name: string, files: Record<string, string>): string {
  const root = fileURLToPath(new URL(`./.output/project-error/${name}/`, import.meta.url));
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  for (const [file, source] of Object.entries(files)) {
    writeFileSync(`${root}${file}`, source);
  }
  return root;
}

function config(root: string): InlineConfig {
  const runtime = fileURLToPath(new URL('../src/runtime/server.ts', import.meta.url));
  return {
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [brumate()],
    resolve: { alias: { 'brumate/server': runtime } },
  };
}

const layouts: [string, Record<string, string>, string[]][] = [
  ['a child', { 'App.brm': parent(['Child']), 'Child.brm': broken }, ['Child.brm']],
  [
    'a child of a child',
    { 'App.brm': parent(['Middle']), 'Middle.brm': parent(['Child']), 'Child.brm': broken },
    ['Child.brm'],
  ],
  [
    'a child behind #defer',
    {
      'App.brm': parent(['Child'], (tag) => `#defer {\n  ${tag}\n} #else {\n  <p>Soon</p>\n}`),
      'Child.brm': broken,
    },
    ['Child.brm'],
  ],
  [
    'two children',
    { 'App.brm': parent(['First', 'Second']), 'First.brm': broken, 'Second.brm': broken },
    ['First.brm', 'Second.brm'],
  ],
];

describe('a compile error in a child component', () => {
  it.each(layouts)('of %s is reported by check and build', async (name, files, failed) => {
    const root = write(name.replaceAll(/\W+/g, '-'), files);
    const { records } = await check(root, { types: false });
    const found: string[] = [];
    for (const record of records) {
      found.push(`${record.file}:${record.range?.start.line} ${record.code}`);
    }
    expect(found.toSorted()).toEqual(failed.map((file) => `${file}:1 BRM004`));
    await expect(
      build({
        ...config(root),
        build: { write: false, ssr: true, rollupOptions: { input: `${root}App.brm` } },
      }),
    ).rejects.toThrow(/(Child|First|Second)\.brm:1:6/);
  });

  it('of the analysis is reported too', async () => {
    const root = write('analysis', { 'App.brm': parent(['Child']), 'Child.brm': twice });
    const { records } = await check(root, { types: false });
    expect(records).toMatchObject([{ file: 'Child.brm', code: 'BRM060' }]);
    await expect(
      build({
        ...config(root),
        build: { write: false, ssr: true, rollupOptions: { input: `${root}App.brm` } },
      }),
    ).rejects.toThrow('BRM060');
  });

  it('leaves the #defer blocks of the other components to be found', () => {
    const overlay =
      "<script>\n  import { $props, $signal } from 'brumate/signals';\n  const { children } = $props<{ children?: unknown }>();\n  let open = $signal(false);\n</script>\n\n<button onClick=(() => (open = !open))>Toggle</button>\n#if (open) {\n  <div>{children}</div>\n}\n";
    const app =
      "<script>\n  import Overlay from './Overlay.brm';\n  import Child from './Child.brm';\n</script>\n\n<Child />\n<Overlay>\n  #defer {\n    <p>Late</p>\n  } #else {\n    <p>Soon</p>\n  }\n</Overlay>\n";
    const defers = analyzeProjectDefers(
      new Map([
        ['/app/App.brm', app],
        ['/app/Child.brm', broken],
        ['/app/Overlay.brm', overlay],
      ]),
    );
    expect(defers.get('/app/App.brm')).toMatchObject([{ component: 'Overlay' }]);
  });

  it('is shown by the dev server, and the page works after a fix without a restart', async () => {
    const root = write('dev', { 'App.brm': parent(['Child']), 'Child.brm': broken });
    const server = await createServer({
      ...config(root),
      appType: 'custom',
      server: { middlewareMode: true, ws: false },
    });
    async function load(): Promise<string> {
      const module = await server.ssrLoadModule('/App.brm');
      return (await render(module.default, {})).html;
    }
    try {
      await expect(load()).rejects.toThrow('Child.brm:1:6');
      writeFileSync(`${root}Child.brm`, fine);
      // The file watcher can take a while to notice the change while other tests run.
      await vi.waitFor(async () => expect(await load()).toContain('fine'), { timeout: 15_000 });
    } finally {
      await server.close();
    }
  });
});
