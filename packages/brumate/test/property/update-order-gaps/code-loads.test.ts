// @vitest-environment happy-dom
// oxlint-disable vitest/expect-expect -- The properties assert in helper functions.
/**
 * Code loads and handler order on a page (ORD-14, BLK-16).
 *
 * Invariants (decisions.md, code loading; the comments of `handlers.ts` and `references.ts`):
 * - The code of each component loads once, however many events need it.
 * - Modules load in parallel, but handlers start in the order of their events, and the
 *   function props that they call start in the order that the handlers made the calls.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { compile } from '../../../src/index.ts';
import { render } from '../../../src/runtime/server.ts';
import { assertProperty } from '../support/run.ts';
import { clearLog, dropLog, pageRuns, readLog } from '../update-order/support.ts';
import { waitForLastCore, watchCore } from '../support/idle.ts';

const root = resolve(import.meta.dirname, '../../.output/property-update-order-gaps');

const ticksSource = `
type Entry = { kind: 'memo' | 'run' | 'clean'; name: string; reads: number[] };
export function run(name: string, reads: number[]): void {
  ((globalThis as { updateLog?: Entry[] }).updateLog ??= []).push({ kind: 'run', name, reads });
}
`;

function toRender(code: string): string {
  return code
    .replace(/\.brm\?brumate-render"/g, '.brm.render.ts"')
    .replace(/\.brm\?brumate-client&part=(\w+)"/g, '.brm.client.$1.ts"')
    .replace(/\.brm\?brumate-client"/g, '.brm.client.ts"');
}

function runState(script: Element): void {
  Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
  try {
    // oxlint-disable-next-line no-eval -- The script is a state record from the server.
    (0, eval)(script.textContent!);
  } finally {
    delete (document as { currentScript?: unknown }).currentScript;
  }
}

interface Opened {
  /** How many times the loader asked for the code of each component, by file name. */
  loads: Map<string, number>;
  stop: () => void;
}

/**
 * Compiles pages that import each other, renders `Page.brm` and resumes it. The code of the
 * component of a file answers after `delays[file]` ms, as a slow network would.
 */
async function openPages(
  files: Record<string, string>,
  delays: Record<string, number>,
): Promise<Opened> {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, 'page-'));
  writeFileSync(join(dir, 'ticks.ts'), ticksSource);
  const modules = new Map<string, { file: string; url: string }>();
  try {
    for (const [filename, source] of Object.entries(files)) {
      writeFileSync(join(dir, filename), source);
    }
    for (const [filename, source] of Object.entries(files)) {
      const compiled = compile(source, { filename, path: join(dir, filename) });
      if (compiled.warnings.length > 0) {
        const messages = compiled.warnings.map((warning) => warning.message);
        throw new Error(`Warnings for ${filename}: ${messages.join('; ')}\n${source}`);
      }
      for (const [part, code] of Object.entries(compiled.parts)) {
        writeFileSync(join(dir, `${filename}.client.${part}.ts`), toRender(code));
      }
      writeFileSync(join(dir, `${filename}.ts`), compiled.server.replace(/\.brm'/g, ".brm.ts'"));
      writeFileSync(join(dir, `${filename}.client.ts`), toRender(compiled.client));
      writeFileSync(join(dir, `${filename}.render.ts`), toRender(compiled.render));
      modules.set(compiled.plan.id, {
        file: filename,
        url: pathToFileURL(join(dir, `${filename}.client.ts`)).href,
      });
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
  await waitForLastCore();
  const server = await import(/* @vite-ignore */ pathToFileURL(join(dir, 'Page.brm.ts')).href);
  const { html, state } = await render(server.default, {});
  document.body.innerHTML = html + state;
  for (const script of document.body.querySelectorAll('script[b-state]')) {
    runState(script);
  }
  vi.resetModules();
  const loads = new Map<string, number>();
  const { start } = await import('../../../src/runtime/loader.ts');
  const stopLoader = start({
    load: async (id) => {
      const module = modules.get(id);
      if (module === undefined) {
        throw new Error(`Unknown module ${id}`);
      }
      loads.set(module.file, (loads.get(module.file) ?? 0) + 1);
      // The files of a build answer in any order.
      await new Promise((done) => setTimeout(done, delays[module.file] ?? 0));
      return import(/* @vite-ignore */ module.url);
    },
  });
  await watchCore();
  return {
    loads,
    stop() {
      stopLoader();
      document.body.innerHTML = '';
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

function pause(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

const kids = 3;

/** A child whose button logs in its own handler, then calls the function prop of the page. */
function printKid(index: number): string {
  return `<script>
  import { $props } from 'brumate/signals';
  import { run } from './ticks.ts';

  const { onPick } = $props<{ onPick: (index: number) => void }>();

  function press() {
    run('h', [${index}]);
    onPick(${index});
  }
</script>

<button class="kid-${index}" onClick=press>Press</button>
`;
}

function printPage(): string {
  const imports: string[] = [];
  const tags: string[] = [];
  for (let index = 0; index < kids; index++) {
    imports.push(`import Kid${index} from './Kid${index}.brm';`);
    tags.push(`<Kid${index} onPick=pick />`);
  }
  return `<script>
  ${imports.join('\n  ')}
  import { run } from './ticks.ts';

  function pick(index: number) {
    run('p', [index]);
  }
</script>

${tags.join('\n')}
`;
}

/** The log of one kind and name, as the numbers they carry. */
function ordered(name: string): number[] {
  return readLog()
    .filter((entry) => entry.name === name)
    .map((entry) => entry.reads[0]!);
}

/**
 * Opens a page, clicks the buttons `.<prefix>-<n>` in groups, and checks the order of the
 * handlers and of the calls that they make, and that each component loaded once.
 */
async function play(
  files: Record<string, string>,
  slow: Record<string, number>,
  prefix: string,
  groups: number[][],
  loaded: (kid: number) => string,
): Promise<void> {
  clearLog();
  const page = await openPages(files, slow);
  try {
    clearLog();
    const pressed: number[] = [];
    for (const group of groups) {
      // The events of a group arrive in one turn, before any code has loaded.
      for (const kid of group) {
        document.querySelector<HTMLElement>(`.${prefix}-${kid}`)!.click();
        pressed.push(kid);
      }
      // oxlint-disable-next-line no-await-in-loop -- Each group waits for the one before.
      await pause(group[0]! % 2 === 0 ? 0 : 20);
    }
    await vi.waitFor(
      () => {
        expect(ordered('h')).toHaveLength(pressed.length);
        expect(ordered('p')).toHaveLength(pressed.length);
      },
      { timeout: 5000 },
    );
    await pause(10);
    // Handlers started in the order of the events, and so did the calls that they made.
    expect(ordered('h')).toEqual(pressed);
    expect(ordered('p')).toEqual(pressed);
    // The code of each component loaded once, though many events needed it.
    for (const [file, count] of page.loads) {
      expect({ file, count }).toEqual({ file, count: 1 });
    }
    for (const kid of pressed) {
      expect(page.loads.get(loaded(kid))).toBe(1);
    }
  } finally {
    page.stop();
    dropLog();
  }
}

/** A component that holds server-rendered children, so its handlers wait for their code. */
const wrap = `<script>
  import { $props } from 'brumate/signals';
  import { run } from './ticks.ts';

  const { index, onPick, children } = $props();

  function press() {
    run('h', [index]);
    onPick(index);
  }
</script>

<button class=(\`wrap-\${index}\`) onClick=press>Press</button>
{children}
`;

/** A component that writes the children of a wrapper, so their code is in its own module. */
function printMid(index: number): string {
  return `<script>
  import { $props } from 'brumate/signals';
  import Wrap from './Wrap.brm';

  const { onPick } = $props();
</script>

<Wrap index=(${index}) {onPick}><p>inside ${index}</p></Wrap>
`;
}

function printWrapPage(): string {
  const imports: string[] = [];
  const tags: string[] = [];
  for (let index = 0; index < kids; index++) {
    imports.push(`import Mid${index} from './Mid${index}.brm';`);
    tags.push(`<Mid${index} onPick=pick />`);
  }
  return `<script>
  ${imports.join('\n  ')}
  import { run } from './ticks.ts';

  function pick(index: number) {
    run('p', [index]);
  }
</script>

${tags.join('\n')}
`;
}

const arbitraryPlan = fc.record({
  delays: fc.array(fc.integer({ min: 0, max: 12 }), { minLength: 5, maxLength: 5 }),
  groups: fc.array(fc.array(fc.nat(kids - 1), { minLength: 1, maxLength: 5 }), {
    minLength: 1,
    maxLength: 3,
  }),
});

describe('code loads and the order of handlers', () => {
  // Presses are clicks on buttons whose code answers after different delays. A group is clicked
  // in one turn, so the later presses wait for code that the earlier ones do not.
  it('starts handlers and the calls they make in event order, and loads each module once', async () => {
    await assertProperty(
      arbitraryPlan,
      async ({ delays, groups }) => {
        const files: Record<string, string> = { 'Page.brm': printPage() };
        const slow: Record<string, number> = { 'Page.brm': delays[3]! };
        for (let index = 0; index < kids; index++) {
          files[`Kid${index}.brm`] = printKid(index);
          slow[`Kid${index}.brm`] = delays[index]!;
        }
        await play(files, slow, 'kid', groups, (kid) => `Kid${kid}.brm`);
      },
      { runs: Math.min(pageRuns(), 100) },
    );
  }, 300_000);

  // The handler of `Wrap` also waits for the code of the children that a `Mid` wrote, so the
  // wait of each handler differs by the load of its own `Mid`.
  it('keeps event order when each handler also waits for its children', async () => {
    await assertProperty(
      arbitraryPlan,
      async ({ delays, groups }) => {
        const files: Record<string, string> = { 'Page.brm': printWrapPage(), 'Wrap.brm': wrap };
        const slow: Record<string, number> = { 'Page.brm': delays[3]!, 'Wrap.brm': delays[4]! };
        for (let index = 0; index < kids; index++) {
          files[`Mid${index}.brm`] = printMid(index);
          slow[`Mid${index}.brm`] = delays[index]!;
        }
        await play(files, slow, 'wrap', groups, (kid) => `Mid${kid}.brm`);
      },
      { runs: Math.min(pageRuns(), 100) },
    );
  }, 300_000);
});
