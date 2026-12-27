import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import type { InlineConfig, Rolldown } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import brumate from '../src/vite.ts';

vi.setConfig({ testTimeout: 60_000 });

const runtime = (name: string): string =>
  fileURLToPath(new URL(`../src/runtime/${name}.ts`, import.meta.url));
const output = fileURLToPath(new URL('./.output/children-client-build/', import.meta.url));

/** A component whose children call a template, which a `Host` shows when it opens. */
function component(script: string, children = '{row()}'): string {
  return `<script>
  import { $signal } from 'brumate/signals';
  import Host from '../Host.brm';
${script}
  let count = $signal(0);
</script>

<button onClick=(() => count++)>{count}</button>
<Host><em>{count}</em> ${children}</Host>
#template row() {
  <i>{label()}</i>
}
`;
}

/** Builds the client of an app with one component, and gives its modules and its code. */
async function bundle(name: string, inner: string): Promise<{ modules: string[]; code: string }> {
  const root = `${output}${name}/`;
  rmSync(root, { recursive: true, force: true });
  mkdirSync(`${root}src/routes`, { recursive: true });
  const files: Record<string, string> = {
    'value.ts': "export const value = 'VALUE-OF-A-MODULE';\n",
    'client.ts':
      "import { start } from 'brumate/loader';\nimport { load } from 'virtual:brumate/manifest';\nstart({ load });\n",
    'server.ts': "export { handle } from 'virtual:brumate/routes';\n",
    'Host.brm': `<script>
  import { $props, $signal } from 'brumate/signals';
  const { children } = $props<{ children?: unknown }>();
  let open = $signal(false);
</script>

<button onClick=(() => (open = !open))>Open</button>
#if (open) {
  <div>{children}</div>
}
`,
    'routes/Inner.brm': inner,
    // Only the server renders the component, so its render is not in the browser.
    'routes/index.brm': "<script>\n  import Inner from './Inner.brm';\n</script>\n\n<Inner />\n",
  };
  for (const [file, source] of Object.entries(files)) {
    writeFileSync(`${root}src/${file}`, source);
  }
  const aliases: Record<string, string> = {};
  for (const entry of ['server', 'client', 'loader', 'static-loader', 'bundles', 'signals']) {
    aliases[`brumate/${entry}`] = runtime(entry);
  }
  for (const entry of ['hot', 'routes', 'context', 'events']) {
    aliases[`brumate/${entry}`] = runtime(entry);
  }
  aliases['brumate/serial'] = runtime('values');
  aliases['brumate/stream'] = runtime('gather');
  const config: InlineConfig = {
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [brumate({ merge: 0 })],
    resolve: { alias: aliases },
    build: {
      outDir: 'dist/client',
      minify: false,
      write: false,
      rolldownOptions: { input: 'src/client.ts' },
    },
  };
  const result = (await build(config)) as Rolldown.RolldownOutput;
  const ids: string[] = [];
  let code = '';
  for (const chunk of result.output) {
    if (chunk.type === 'chunk') {
      ids.push(...chunk.moduleIds);
      code += chunk.code;
    }
  }
  return { modules: ids, code };
}

/** A function of the component that reads an import, and no other code of the browser does. */
const reads =
  "  import { value } from '../value.ts';\n  function label() {\n    return value;\n  }";

/** How the template of the children reaches the import. */
const reaches: [string, string][] = [
  ['through a function', reads],
  [
    'through a function that calls a function',
    "  import { value } from '../value.ts';\n  function label() {\n    return next();\n  }\n  function next() {\n    return value;\n  }",
  ],
];

describe('the export of children uses only functions that the browser has', () => {
  for (const [name, script] of reaches) {
    it(`adds no module to the client build for a template, ${name}`, async () => {
      const built = await bundle(name.replaceAll(' ', '-'), component(script));
      expect(built.code).not.toContain('VALUE-OF-A-MODULE');
      expect(built.code).not.toContain('function label$');
      expect(built.modules.join('\n')).not.toContain('value.ts');
    });
  }

  it('uses a function that a handler calls', async () => {
    const script =
      "  import { value } from '../value.ts';\n  function label() {\n    return value + count;\n  }";
    const children = '{row()} <button onClick=(() => console.log(label()))>Log</button>';
    const built = await bundle('handled', component(script, children));
    expect(built.code).toContain('function label$');
    expect(built.code).toContain('VALUE-OF-A-MODULE');
  });
});
