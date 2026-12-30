import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { vi } from 'vitest';
import { analyzeProject, compile } from '../../../src/index.ts';
import { render } from '../../../src/runtime/server.ts';
import type { LoaderOptions } from '../../../src/runtime/boot.ts';
import { idle, waitForLastCore, watchCore } from '../support/idle.ts';

const root = resolve(import.meta.dirname, '../../.output/property-blocks');

/** A page that is compiled once and opened many times. */
export interface Prepared {
  dir: string;
  /** Component ID to file name. */
  ids: Map<string, string>;
}

export interface Opened {
  /** The HTML of the server render, before the state records. */
  html: string;
  /** With `lateChunks`: appends the stream chunks, which settle `#loading` bodies. */
  stream: () => Promise<void>;
  stop: () => void;
}

/**
 * The gate of the async memos. A load is a promise that a command settles.
 * While `mode` is `auto`, which the server render uses, a load settles at once.
 */
export const gateSource = `
export interface Load {
  id: number;
  done: (value: { name: string }) => void;
  fail: (error: Error) => void;
}

export function load(id: number): Promise<{ name: string }> {
  const state = ((globalThis as any).blockGate ??= { mode: 'auto', loads: [] as Load[] });
  if (state.mode === 'auto') {
    return Promise.resolve({ name: 'v' + id });
  }
  return new Promise((done, fail) => {
    state.loads.push({ id, done, fail });
  });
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

/** Appends streamed markup and runs its inline scripts in order, as a browser does. */
function appendChunk(html: string): void {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const node of Array.from(template.content.childNodes)) {
    document.body.append(node);
    if (node.nodeName === 'SCRIPT' && !(node as Element).hasAttribute('type')) {
      runState(node as Element);
    }
  }
}

/**
 * Compiles a page once, as `Page.brm`, with the components of `extra` (file name to source)
 * that it imports. A file of `extra` that is not `.brm` is written as it is. `./gate.ts` in a
 * script is the gate of the async memos.
 */
export function prepare(
  name: string,
  source: string,
  extra: Record<string, string> = {},
): Prepared {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, `${name}-`));
  writeFileSync(join(dir, 'gate.ts'), gateSource);
  const sources = new Map([['Page.brm', source], ...Object.entries(extra)]);
  // The sources must exist on disk for the imports between them.
  for (const [filename, text] of sources) {
    writeFileSync(join(dir, filename), text);
  }
  const components = new Map([...sources].filter(([filename]) => filename.endsWith('.brm')));
  const liveProps = analyzeProject(components);
  const ids = new Map<string, string>();
  for (const [filename, text] of sources) {
    if (!filename.endsWith('.brm')) {
      continue;
    }
    const compiled = compile(text, {
      filename,
      liveProps: liveProps.get(filename),
      path: join(dir, filename),
    });
    if (compiled.warnings.length > 0) {
      const messages = compiled.warnings.map((warning) => warning.message);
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

export function release(prepared: Prepared): void {
  rmSync(prepared.dir, { recursive: true, force: true });
}

let current: Opened | undefined;

/** The errors that the loader of the open page reported. */
export const errors: unknown[] = [];

/** Renders the page on the server, puts it in the document and resumes it. */
export async function open(
  prepared: Prepared,
  props: Record<string, unknown>,
  // `begin` replaces the one start of the page, such as with restarts. Its `start` takes options
  // that add to those of the page, and it returns the stop of the page.
  options: {
    lateChunks?: boolean;
    begin?: (start: (more?: Partial<LoaderOptions>) => () => void) => () => void;
  } = {},
): Promise<Opened> {
  // A page of an earlier case or step must not stay on.
  current?.stop();
  // Its core can still be on the way, such as when no event reached it.
  await waitForLastCore();
  function file(name: string): string {
    return pathToFileURL(join(prepared.dir, name)).href;
  }
  // The server render settles every load at once.
  resetGate('auto');
  const server = await import(/* @vite-ignore */ file('Page.brm.ts'));
  const { html, state, pending, head } = await render(server.default, props);
  document.head.innerHTML = head;
  document.body.innerHTML = html + state;
  for (const script of document.body.querySelectorAll('script[b-state]')) {
    runState(script);
  }
  // The chunks of the stream, which settle `#loading` bodies, as the browser gets them.
  async function stream(): Promise<void> {
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
  }
  if (options.lateChunks !== true) {
    await stream();
  }
  // The browser loads wait for a command.
  resetGate('manual');
  vi.resetModules();
  const { start } = await import('../../../src/runtime/loader.ts');
  errors.length = 0;
  const loaderOptions: LoaderOptions = {
    onError: (error) => {
      errors.push(error);
    },
    load: async (id) => {
      const filename = prepared.ids.get(id);
      if (filename === undefined) {
        throw new Error(`Unknown module ${id}`);
      }
      return import(/* @vite-ignore */ file(`${filename}.client.ts`));
    },
  };
  const startLoader = (more?: Partial<LoaderOptions>): (() => void) =>
    start({ ...loaderOptions, ...more });
  const stopLoader = options.begin ? options.begin(startLoader) : startLoader();
  await watchCore();
  const opened: Opened = {
    html,
    stream,
    stop() {
      stopLoader();
      document.body.innerHTML = '';
      if (current === opened) {
        current = undefined;
      }
    },
  };
  current = opened;
  return opened;
}

export interface Gate {
  mode: 'auto' | 'manual';
  loads: Array<{
    id: number;
    done: (value: { name: string }) => void;
    fail: (error: Error) => void;
  }>;
}

export function gate(): Gate {
  return ((globalThis as { blockGate?: Gate }).blockGate ??= { mode: 'auto', loads: [] });
}

export function resetGate(mode: Gate['mode']): void {
  (globalThis as { blockGate?: Gate }).blockGate = { mode, loads: [] };
}

export function pause(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/**
 * Waits for the runtime to run the events so far, then until `read` gives `expected`, for at
 * most 3 s, then a moment for late changes. It does not wait for a load of the gate.
 */
export async function settleTo(read: () => string, expected: string): Promise<void> {
  // Without this, a check that expects no change passes before the event ran.
  await idle();
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && read() !== expected) {
    // The steps run in order, and each waits for the page.
    // oxlint-disable-next-line no-await-in-loop
    await pause(1);
  }
  // A moment for changes that should not happen.
  await pause(4);
}

export function click(selector: string): void {
  const element = document.querySelector<HTMLElement>(selector);
  if (element === null) {
    throw new Error(`No element for ${selector}`);
  }
  element.click();
}

/** The time that a property may take. `FC_RUNS=2000` needs minutes. */
export const longTest = 3_600_000;

/** Throws when a condition fails, so a check can run inside a branch. */
export function check(ok: boolean, message: string): void {
  if (!ok) {
    throw new Error(message);
  }
}
