import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { vi } from 'vitest';
import { analyzeProject, compile } from '../../../src/index.ts';
import type { Component } from '../../../src/runtime/server.ts';
import { render } from '../../../src/runtime/server.ts';
import { waitForLastCore, watchCore } from '../support/idle.ts';

const root = resolve(import.meta.dirname, '../../.output/property-scopes');

/** A component that logs when its effect and its `$client` callback run, and in their cleanups. */
const leaf = `<script>
  import { $client, $effect, $props, $signal } from 'brumate/signals';

  const { name } = $props<{ name: string }>();
  let tick = $signal(0);

  $effect(() => {
    if (tick < 0) {
      return;
    }
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`effect-up:\${name}\`);
    return () => log.push(\`effect-down:\${name}\`);
  });

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`client-up:\${name}\`);
    return () => log.push(\`client-down:\${name}\`);
  }, 'load');
</script>

<span class="leaf">{name}</span><button class="tick" onClick=(() => tick++)>{tick}</button>
`;

/** A component that wraps its children, so the children are inserted into another scope. */
const box = `<script>
  import { $client, $effect, $props, $signal } from 'brumate/signals';

  const { name, children } = $props<{ name: string; children?: unknown }>();
  let tick = $signal(0);

  $effect(() => {
    if (tick < 0) {
      return;
    }
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`effect-up:\${name}\`);
    return () => log.push(\`effect-down:\${name}\`);
  });

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`client-up:\${name}\`);
    return () => log.push(\`client-down:\${name}\`);
  }, 'load');
</script>

<div class="box">{children}<button class="tick" onClick=(() => tick++)>{tick}</button></div>
`;

/** The blocks the host renders, as markup. The `boxed` variant puts them in a component. */
const blocks = `<Leaf name="top" />
    #for (row of rows by row) {
      <Leaf name=(\`row\${row}\`) />
      #if (inner) {
        <Leaf name=(\`in\${row}\`) />
      }
      <Leaf name=(\`after\${row}\`) />
    }
    <Leaf name="tail" />
    #if (inner) {
      <Leaf name="end" />
    }`;

function host(boxed: boolean): string {
  const body = boxed ? `<Box name="box">\n    ${blocks}\n    </Box>` : blocks;
  return `<script>
  import { $props, $signal } from 'brumate/signals';
  import Leaf from './Leaf.brm';
  import Box from './Box.brm';

  const { startShow, startInner, startRows } = $props<{
    startShow: boolean;
    startInner: boolean;
    startRows: number[];
  }>();
  let show = $signal(startShow);
  let inner = $signal(startInner);
  let rows = $signal<number[]>(startRows);
  let next = $signal(100);
</script>

<button class="toggle" onClick=(() => (show = !show))>Show</button>
<button class="inner" onClick=(() => (inner = !inner))>Inner</button>
<button class="push" onClick=(() => { rows = [...rows, next]; next++; })>Push</button>
<button class="drop-first" onClick=(() => (rows = rows.slice(1)))>First</button>
<button class="drop-last" onClick=(() => (rows = rows.slice(0, -1)))>Last</button>
<button class="reverse" onClick=(() => (rows = [...rows].reverse()))>Reverse</button>
<button class="clear" onClick=(() => (rows = []))>Clear</button>
#if (show) {
  ${body.replaceAll('\n    ', '\n  ')}
}
`;
}

export type Variant = 'flat' | 'boxed';

export interface Prepared {
  dir: string;
  /** Component ID to file name. */
  ids: Map<string, string>;
}

export interface HostProps {
  startShow: boolean;
  startInner: boolean;
  startRows: number[];
}

export interface Opened {
  stop: () => void;
}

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

/** Compiles the host of a variant and its components once. */
export function prepare(variant: Variant): Prepared {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, `${variant}-`));
  const sources = new Map([
    ['Host.brm', host(variant === 'boxed')],
    ['Leaf.brm', leaf],
    ['Box.brm', box],
  ]);
  const liveProps = analyzeProject(sources);
  const ids = new Map<string, string>();
  for (const [name, source] of sources) {
    // The sources must exist on disk for the imports between them.
    writeFileSync(join(dir, name), source);
  }
  for (const [name, source] of sources) {
    const compiled = compile(source, {
      filename: name,
      liveProps: liveProps.get(name),
      path: join(dir, name),
    });
    // The `load` trigger is the one that runs a callback at once, which the tests need.
    for (const warning of compiled.warnings) {
      if (!warning.message.includes('runs before any interaction')) {
        throw new Error(`Warnings for ${name}: ${warning.message}`);
      }
    }
    for (const [part, code] of Object.entries(compiled.parts)) {
      writeFileSync(join(dir, `${name}.client.${part}.ts`), toRender(code));
    }
    writeFileSync(join(dir, `${name}.ts`), compiled.server.replace(/\.brm'/g, ".brm.ts'"));
    writeFileSync(join(dir, `${name}.client.ts`), toRender(compiled.client));
    writeFileSync(join(dir, `${name}.render.ts`), toRender(compiled.render));
    ids.set(compiled.plan.id, name);
  }
  return { dir, ids };
}

export function release(prepared: Prepared): void {
  rmSync(prepared.dir, { recursive: true, force: true });
}

/** Renders the host on the server, puts the page in the document and resumes it. */
export async function open(prepared: Prepared, props: HostProps): Promise<Opened> {
  // The core of the page before can still be on the way, such as when no event reached it.
  await waitForLastCore();
  function file(name: string): string {
    return pathToFileURL(join(prepared.dir, name)).href;
  }
  const server = await import(/* @vite-ignore */ file('Host.brm.ts'));
  const { html, state } = await render(server.default, props);
  document.body.innerHTML = html + state;
  for (const script of document.body.querySelectorAll('script[b-state]')) {
    runState(script);
  }
  vi.resetModules();
  const { start } = await import('../../../src/runtime/loader.ts');
  const stopLoader = start({
    load: async (id) => {
      const name = prepared.ids.get(id);
      if (name === undefined) {
        throw new Error(`Unknown module ${id}`);
      }
      return import(/* @vite-ignore */ file(`${name}.client.ts`));
    },
  });
  await watchCore();
  return {
    stop() {
      stopLoader();
      document.body.innerHTML = '';
    },
  };
}

/** The server module of the host, for renders that need no browser. */
export async function serverComponent(prepared: Prepared): Promise<Component> {
  const module = await import(
    /* @vite-ignore */ pathToFileURL(join(prepared.dir, 'Host.brm.ts')).href
  );
  return module.default;
}
