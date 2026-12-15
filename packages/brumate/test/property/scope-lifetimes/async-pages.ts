import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { analyzeProject, compile } from '../../../src/index.ts';
import { gateSource } from '../block-machines/harness.ts';
import type { Prepared } from '../block-machines/harness.ts';
import { defaultRuns } from '../support/run.ts';

const root = resolve(import.meta.dirname, '../../.output/property-scopes-await');

function toRender(code: string): string {
  return code
    .replace(/\.brm\?brumate-render"/g, '.brm.render.ts"')
    .replace(/\.brm\?brumate-client&part=(\w+)"/g, '.brm.client.$1.ts"')
    .replace(/\.brm\?brumate-client"/g, '.brm.client.ts"');
}

/**
 * Compiles a page, `Page.brm`, with the other files of `files` (file name to source). A `.brm`
 * file is compiled, and any other file is written as it is. `./gate.ts` is the gate of the async
 * memos of `block-machines/harness.ts`. The result opens with `open` of that harness.
 */
export function prepareFiles(name: string, files: Record<string, string>): Prepared {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, `${name}-`));
  writeFileSync(join(dir, 'gate.ts'), gateSource);
  const sources = new Map<string, string>();
  for (const [filename, text] of Object.entries(files)) {
    // The sources must exist on disk for the imports between them.
    writeFileSync(join(dir, filename), text);
    if (filename.endsWith('.brm')) {
      sources.set(filename, text);
    }
  }
  const liveProps = analyzeProject(sources);
  const ids = new Map<string, string>();
  for (const [filename, text] of sources) {
    const compiled = compile(text, {
      filename,
      liveProps: liveProps.get(filename),
      path: join(dir, filename),
    });
    // The `load` trigger is the one that runs a callback at once, which the tests need.
    const warnings = compiled.warnings.filter(
      (warning) => !warning.message.includes('runs before any interaction'),
    );
    if (warnings.length > 0) {
      const messages = warnings.map((warning) => warning.message);
      throw new Error(`Warnings for ${name}/${filename}: ${messages.join('; ')}\n${text}`);
    }
    for (const [part, code] of Object.entries(compiled.parts)) {
      writeFileSync(join(dir, `${filename}.client.${part}.ts`), toRender(code));
    }
    writeFileSync(join(dir, `${filename}.ts`), compiled.server.replace(/\.brm'/g, ".brm.ts'"));
    writeFileSync(join(dir, `${filename}.client.ts`), toRender(compiled.client));
    writeFileSync(join(dir, `${filename}.render.ts`), toRender(compiled.render));
    ids.set(compiled.plan.id, filename);
  }
  return { dir, ids };
}

export function releaseFiles(prepared: Prepared): void {
  rmSync(prepared.dir, { recursive: true, force: true });
}

/** The log that the pages write: `globalThis.scopeLog`. */
export function log(): string[] {
  return ((globalThis as { scopeLog?: string[] }).scopeLog ??= []);
}

/** The holds of the async effects: a run waits until the test releases it. */
export interface Hold {
  name: string;
  done: () => void;
}

export function holds(): Hold[] {
  return ((globalThis as { scopeHolds?: Hold[] }).scopeHolds ??= []);
}

/** Drops what the pages left in the globals. */
export function resetGlobals(): void {
  delete (globalThis as { scopeLog?: unknown }).scopeLog;
  delete (globalThis as { scopeHolds?: unknown }).scopeHolds;
  delete (globalThis as { scopeGeneration?: unknown }).scopeGeneration;
}

/**
 * A host with a `#loading` body. The body holds a leaf, and rows of leaves. A leaf has a memo of
 * its own that loads, an async effect that waits for a hold, and a button that waits with
 * `$resolve`.
 */
export const bodyFiles: Record<string, string> = {
  'Page.brm': `<script>
  import { $props, $signal } from 'brumate/signals';
  import Leaf from './Leaf.brm';

  const { startShow, startRows } = $props<{ startShow: boolean; startRows: number[] }>();
  let show = $signal(startShow);
  let rows = $signal<number[]>(startRows);
  let next = $signal(100);
</script>

<button class="toggle" onClick=(() => (show = !show))>Toggle</button>
<button class="push" onClick=(() => { rows = [...rows, next]; next++; })>Push</button>
<button class="drop-first" onClick=(() => (rows = rows.slice(1)))>First</button>
<button class="drop-last" onClick=(() => (rows = rows.slice(0, -1)))>Last</button>
#if (show) {
  <Leaf name="top" num=(1) />
  #for (row of rows by row) {
    <Leaf name=(\`row\${row}\`) num=(row + 10) />
  }
}
`,
  'Leaf.brm': `<script>
  import { $effect, $memo, $props, $resolve, $signal } from 'brumate/signals';
  import { load } from './gate.ts';

  const { name, num } = $props<{ name: string; num: number }>();
  let tick = $signal(0);
  let bump = $signal(0);
  const mine = $memo(load(num * 100 + bump));

  $effect(async () => {
    if (tick < 0) {
      return;
    }
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`effect-up:\${name}\`);
    await new Promise<void>((done) => {
      ((globalThis as any).scopeHolds ??= []).push({ name, done });
    });
    return () => log.push(\`effect-down:\${name}\`);
  });

  async function wait() {
    const log = ((globalThis as any).scopeLog ??= []);
    try {
      const value = await $resolve(mine);
      log.push(\`resolved:\${name}:\${value.name}\`);
    } catch (error) {
      log.push(\`rejected:\${name}:\${(error as Error).name}\`);
    }
  }
</script>

<span class="leaf">{name}</span>
<button class="tick" onClick=(() => tick++)>{tick}</button>
<button class="bump" onClick=(() => bump++)>{bump}</button>
<button class="wait" onClick=wait>Wait</button>
#loading (mine) {
  <span class="mine">{mine.name}</span>
} #else {
  <span class="wait-text">...</span>
}
`,
};

/** A page whose block holds components that wait at `await $memo(...)` in their script. */
export const lateFiles: Record<string, string> = {
  'Page.brm': `<script>
  import { $props, $signal } from 'brumate/signals';
  import Late from './Late.brm';

  const { startShow, startRows } = $props<{ startShow: boolean; startRows: number[] }>();
  let show = $signal(startShow);
  let rows = $signal<number[]>(startRows);
  let next = $signal(100);
</script>

<button class="toggle" onClick=(() => (show = !show))>Toggle</button>
<button class="push" onClick=(() => { rows = [...rows, next]; next++; })>Push</button>
<button class="drop-first" onClick=(() => (rows = rows.slice(1)))>First</button>
<button class="drop-last" onClick=(() => (rows = rows.slice(0, -1)))>Last</button>
#if (show) {
  <Late n=(1) />
  #for (row of rows by row) {
    <Late n=(row + 10) />
  }
}
`,
  'Late.brm': `<script>
  import { $client, $memo, $props } from 'brumate/signals';
  import { load } from './gate.ts';

  const { n } = $props<{ n: number }>();
  const data = await $memo(load(n * 100));

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`up:\${n}\`);
    return () => log.push(\`down:\${n}\`);
  }, 'load');
</script>

<p class="late">{data.name}</p>
`,
};

/**
 * A page with providers of a context. Each provider takes a new generation from a counter, so a
 * reader that shows the generation tells which provider it read. The readers sit in the children
 * of a provider, in rows, and one sits outside every provider with a fallback.
 */
export const contextFiles: Record<string, string> = {
  'ctx.ts': `import { createContext } from 'brumate/context';

export const Gen = createContext<{ tag: string; gen: number }>('scope-gen');

/** The next generation. It is on \`globalThis\`, so the server and the browser share one count. */
export function nextGeneration(): number {
  const holder = globalThis as { scopeGeneration?: number };
  holder.scopeGeneration = (holder.scopeGeneration ?? 0) + 1;
  return holder.scopeGeneration;
}
`,
  'Provider.brm': `<script>
  import { $props, $setContext } from 'brumate/signals';
  import { Gen, nextGeneration } from './ctx.ts';

  const { tag, children } = $props<{ tag: string; children?: unknown }>();
  $setContext(Gen, { tag, gen: nextGeneration() });
</script>

<div class="provider">{children}</div>
`,
  'Reader.brm': `<script>
  import { $getContext, $props } from 'brumate/signals';
  import { Gen } from './ctx.ts';

  const { name } = $props<{ name: string }>();
  const found = $getContext(Gen, undefined);
</script>

<span class="reader">{name}:{found ? found.tag + ':' + found.gen : 'none'}</span>
`,
  // The same reader with a button that writes a signal, so its markup has a marker. A reader
  // with nothing that changes has none, which \`staticFiles\` below uses.
  'Marked.brm': `<script>
  import { $getContext, $props, $signal } from 'brumate/signals';
  import { Gen } from './ctx.ts';

  const { name } = $props<{ name: string }>();
  const found = $getContext(Gen, undefined);
  let clicks = $signal(0);
</script>

<span class="reader">{name}:{found ? found.tag + ':' + found.gen : 'none'}</span>
<button class="mark" onClick=(() => clicks++)>{clicks}</button>
`,
  'Page.brm': `<script>
  import { $props, $signal } from 'brumate/signals';
  import Marked from './Marked.brm';
  import Provider from './Provider.brm';
  import Reader from './Reader.brm';

  const { startShow, startNested, startOutside, startRows } = $props<{
    startShow: boolean;
    startNested: boolean;
    startOutside: boolean;
    startRows: number[];
  }>();
  let show = $signal(startShow);
  let nested = $signal(startNested);
  let outside = $signal(startOutside);
  let rows = $signal<number[]>(startRows);
  let next = $signal(100);
</script>

<button class="toggle" onClick=(() => (show = !show))>Toggle</button>
<button class="nested" onClick=(() => (nested = !nested))>Nested</button>
<button class="outside" onClick=(() => (outside = !outside))>Outside</button>
<button class="push" onClick=(() => { rows = [...rows, next]; next++; })>Push</button>
<button class="drop-first" onClick=(() => (rows = rows.slice(1)))>First</button>
<button class="drop-last" onClick=(() => (rows = rows.slice(0, -1)))>Last</button>
#if (show) {
  <Provider tag="outer">
    <Reader name="first" />
    #for (row of rows by row) {
      <Reader name=(\`row\${row}\`) />
      #if (nested) {
        <Provider tag="inner">
          <Reader name=(\`deep\${row}\`) />
        </Provider>
      }
    }
  </Provider>
}
#if (outside) {
  <Marked name="bare" />
}
`,
};

/** The page of `contextFiles` with a reader that has no marker outside every provider. */
export const staticFiles: Record<string, string> = {
  ...contextFiles,
  'Page.brm': contextFiles['Page.brm']!.replace('<Marked name="bare" />', '<Reader name="bare" />'),
};

/** Runs per page property: `FC_RUNS` up to 500, since each case resumes a page and takes steps. */
export function pageRuns(): number {
  const value = Number(process.env.FC_RUNS);
  const total = Number.isInteger(value) && value > 0 ? value : defaultRuns;
  return Math.min(total, 500);
}
