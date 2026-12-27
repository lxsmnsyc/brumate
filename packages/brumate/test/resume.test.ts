// @vitest-environment happy-dom
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Mock } from 'vitest';
import { findError } from '../src/error-catalog.ts';
import { analyzeProject, compile } from '../src/index.ts';
import { getFeatures } from '../src/features.ts';
import { resolveFromDisk } from '../src/modules.ts';
import { generateShared } from '../src/shared-module.ts';
import {
  handleRoute,
  render as renderParts,
  stateScript,
  useSerialEntry,
} from '../src/runtime/server.ts';
import type { Component, PageState } from '../src/runtime/server.ts';
import type { SerialEntry } from '../src/runtime/values.ts';
import { toChunkStream } from '../src/runtime/stream.ts';
import type * as ClientApi from '../src/runtime/client.ts';
import type { CoreOptions, Scope } from '../src/runtime/client/state.ts';
import type { Boundary } from '../src/runtime/client/waits.ts';
import type { MarkupLoad } from './render/markupData.ts';
import type { UserLoad } from './render/waitData.ts';

// The DOM environment replaces URL, so paths are plain strings.
const input = resolve(import.meta.dirname, 'render');
const output = resolve(import.meta.dirname, '.output/resume');
const file = (name: string): string => pathToFileURL(join(output, name)).href;
const modules = new Map<string, string>();

beforeAll(() => {
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  const sources = new Map(
    readdirSync(input)
      .filter((name) => name.endsWith('.brm'))
      .map((name) => [name, readFileSync(join(input, name), 'utf8')]),
  );
  // Compiled as the Vite plugin does, with the props that parents can change.
  const liveProps = analyzeProject(sources);
  // `brumate/forms`, a module function of the package, as if it were next to the components.
  const forms = {
    path: join(input, 'forms.brm.ts'),
    source: readFileSync(resolve(import.meta.dirname, '../forms/forms.brm.ts'), 'utf8'),
  };
  writeFileSync(join(output, 'forms.brm.ts'), forms.source);
  writeFileSync(join(output, 'forms.brm.ts.shared.ts'), generateShared(forms).code);
  const resolveModule = (specifier: string, importer: string) =>
    specifier === 'brumate/forms' ? forms : resolveFromDisk(specifier, importer);
  for (const name of readdirSync(input)) {
    if (!name.endsWith('.brm')) {
      copyFileSync(join(input, name), join(output, name));
      // The code of a module function that the browser runs, shared by every call.
      if (name.endsWith('.brm.ts')) {
        const module = { path: join(input, name), source: readFileSync(join(input, name), 'utf8') };
        writeFileSync(join(output, `${name}.shared.ts`), generateShared(module).code);
      }
      continue;
    }
    const { server, client, parts, render, plan } = compile(sources.get(name)!, {
      filename: name,
      liveProps: liveProps.get(name),
      path: join(input, name),
      resolveModule,
      // The class of the serial entry of the tests, `render/money.ts`.
      sendableClasses: ['Money'],
    });
    for (const [part, code] of Object.entries(parts)) {
      writeFileSync(join(output, `${name}.client.${part}.ts`), toRender(code));
    }
    writeFileSync(join(output, `${name}.ts`), server.replace(/\.brm'/g, ".brm.ts'"));
    writeFileSync(join(output, `${name}.client.ts`), toRender(client));
    writeFileSync(join(output, `${name}.render.ts`), toRender(render));
    modules.set(plan.id, file(`${name}.client.ts`));
  }
}, 60_000); // The compile of the fixtures runs beside other test files, which can slow it.

let stop: (() => void) | undefined;

/** Points imports of render modules and client parts at the files that the tests write. */
function toRender(code: string): string {
  return code
    .replace(/\.brm\?brumate-render"/g, '.brm.render.ts"')
    .replace(/\.brm\?brumate-client&part=(\w+)"/g, '.brm.client.$1.ts"')
    .replace(/\.brm\?brumate-client"/g, '.brm.client.ts"')
    .replace(/\.brm\.ts\?brumate-shared"/g, '.brm.ts.shared.ts"');
}

/**
 * Runs an inline script, as a browser does. The test DOM does not run
 * scripts, so it runs with a global eval, with the script as
 * `document.currentScript`, which a state record reads.
 */
function run(script: Element): void {
  Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
  try {
    // oxlint-disable-next-line no-eval -- The script is a state record or the swap code from the server.
    (0, eval)(script.textContent!);
  } finally {
    delete (document as { currentScript?: unknown }).currentScript;
  }
}

/** Shows a page and runs its state records, as a browser does while it parses the page. */
function show(html: string): void {
  document.body.innerHTML = html;
  document.body.querySelectorAll('script[b-state]').forEach(run);
}

/** Appends streamed markup and runs its inline scripts in order, as a browser does. */
function appendChunk(html: string, parent: Element = document.body): void {
  const template = document.createElement('template');
  template.innerHTML = html;
  // A copy, because appending moves nodes out of the live list.
  for (const node of Array.from(template.content.childNodes)) {
    parent.append(node);
    if (node.nodeName === 'SCRIPT' && !(node as Element).hasAttribute('type')) {
      run(node as Element);
    }
  }
}

function inputIds(): string[] {
  return [...document.querySelectorAll('input')].map((field) => field.id);
}

function items(): string[] {
  return [...document.querySelectorAll('li')].map((li) => li.textContent!);
}

function buttons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('li button')];
}

afterEach(() => {
  stop?.();
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

/** Delays loading some parts, to test the order in which handlers run. */
/** Milliseconds that the module of each component takes to load, by ID, or `all` for every one. */
type PartDelays = Record<string, number>;

/** The components whose modules the loader and the core loaded, by ID. */
const loadedParts: string[] = [];

async function resume(
  name: string,
  props: unknown,
  delays: PartDelays = {},
  serial?: SerialEntry,
  /** `dev` keeps the real error in a `#catch`. Production sends a safe one. */
  options: { dev?: boolean } = {},
): Promise<void> {
  const server = await import(file(`${name}.brm.ts`));
  const { html, state } = await renderParts(server.default, props, options);
  show(html + state);
  await startLoader(delays, serial);
}

/** Starts the loader on the page that is shown, with the compiled client modules. */
async function startLoader(delays: PartDelays = {}, serial?: SerialEntry): Promise<void> {
  loadedParts.length = 0;
  vi.resetModules();
  const { start } = await import('../src/runtime/loader.ts');
  stop = start({
    ...(serial ? { serial: async () => serial } : {}),
    load: async (id) => {
      loadedParts.push(id);
      await new Promise((done) => setTimeout(done, delays[id] ?? delays.all ?? 0));
      return import(modules.get(id)!);
    },
  });
}

/**
 * Waits for an assertion. The first event in a test imports modules that the
 * test runner transforms on demand, which can take more than a second when
 * other test files run at the same time.
 */
function waitFor(assertion: () => void): Promise<void> {
  return vi.waitFor(assertion, { timeout: 5000 });
}

function firstGroup(): Element {
  return document.querySelector('.group')!;
}

function text(selector: string): string {
  return document.querySelector(selector)!.textContent!;
}

/**
 * Marks a state record as navigation does for a page whose IDs it moved by 5.
 * It marks every record, also the ones that only settle promises.
 */
function moved(record: string): string {
  return record.replace('<script ', '<script b-offset="5" b-root="5" ');
}

/** Presses a key on the list of the page, and returns the event. */
function press(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  document.querySelector('.list')!.dispatchEvent(event);
  return event;
}

function click(element: Element): void {
  element.dispatchEvent(new Event('click', { bubbles: true }));
}

/** What `render/runs.ts` recorded, as `<name> <value>`. */
function runs(): string[] {
  return ((globalThis as { runs?: string[] }).runs ??= []);
}

/** What `render/runs.ts` recorded with a name. */
function runsOf(name: string): string[] {
  return runs().filter((entry) => entry.startsWith(`${name} `));
}

/** Forgets the runs so far, such as those of the server render. */
function clearRuns(): void {
  runs().length = 0;
}

/**
 * Shows `boom.brm` of build `b1`, with a server of `server`, and starts the
 * loader with handler parts that fail to load. Returns the calls to
 * `location.reload` and the `brumate:skew` events.
 */
async function failingHandlers(
  server: string,
  missingBundle = false,
): Promise<{
  reload: Mock<() => void>;
  skews: string[];
  reported: unknown[];
  restart: () => Promise<void>;
}> {
  const component = await import(file('boom.brm.ts'));
  const runtime = await import('../src/runtime/server.ts');
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
    runtime.handleRequest({}, new Request(`http://localhost${url}`, init), '/_brumate', {
      build: server,
    }),
  );
  const reload = vi.fn<() => void>();
  const { href, origin } = window.location;
  vi.stubGlobal('location', { href, origin, reload, assign: vi.fn<(url: string) => void>() });
  const skews: string[] = [];
  const reported: unknown[] = [];
  const onSkew = (event: Event): void => {
    skews.push((event as CustomEvent<string>).detail);
  };
  document.addEventListener('brumate:skew', onSkew);
  const restart = async (): Promise<void> => {
    stop?.();
    let bundles: Parameters<typeof runtime.render>[2] = { build: 'b1' };
    if (missingBundle) {
      // The server names the bundle of the page, which is gone from the build.
      const { state } = await runtime.render(component.default, {}, { build: 'b1' });
      const root = /\bm:\s*['"]([^'"]+)['"]/.exec(state)![1]!;
      bundles = {
        build: 'b1',
        bundles: {
          chunks: { [root]: file('gone-bundle.js') },
          members: { [root]: [root] },
        },
      };
    }
    const { html, state } = await runtime.render(component.default, {}, bundles);
    show(html + state);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    // The code of the page fails to load, as a module that throws or a file that is gone does.
    const load = missingBundle
      ? (await import('../src/runtime/bundles.ts')).load
      : () => Promise.reject(new Error('Top level'));
    stop = start({
      build: 'b1',
      onError: (error) => reported.push(String(error)),
      load,
    });
  };
  await restart();
  onTestFinished(() => document.removeEventListener('brumate:skew', onSkew));
  return { reload, skews, reported, restart };
}

describe('resume', () => {
  it('reads state records that run after the core starts, also inside other markup', async () => {
    const { streamState } = await import('../src/runtime/server.ts');
    const records: string[] = [];
    await streamState({ 0: { k: 1, m: 'Test', s: [7] } }, (record) => {
      records.push(stateScript(record, records.length === 0, { define: true }));
    });
    document.body.innerHTML = '';
    vi.resetModules();
    const client = await import('../src/runtime/client.ts');
    client.init({
      load: async () => ({ id: 'Test', props: {}, g: {} }),
      listen: () => {},
    });
    const holder = document.createElement('div');
    document.body.append(holder);
    appendChunk(`<p>Inserted</p>${records[0]!}`, holder);
    // The core reads a record as soon as its script runs.
    expect(client.get(client.scopes.get(0)!, 0)).toBe(7);
    client.dispose();
  });

  it('reads a Map, a Set or an object that holds itself in the order it had', async () => {
    const { streamState } = await import('../src/runtime/server.ts');
    const map = new Map<unknown, unknown>();
    map.set(map, 1);
    map.set(null, 2);
    map.set('</s>', 3);
    map.set('b', map);
    const set = new Set<unknown>();
    set.add(set);
    set.add('x');
    const object: Record<string, unknown> = {};
    object.p0 = object;
    object.p1 = 1;
    const records: string[] = [];
    await streamState({ 0: { k: 1, m: 'Test', s: [map, set, object] } }, (record) => {
      records.push(stateScript(record, records.length === 0, { define: true }));
    });
    document.body.innerHTML = '';
    vi.resetModules();
    const client = await import('../src/runtime/client.ts');
    client.init({ load: async () => ({ id: 'Test', props: {}, g: {} }), listen: () => {} });
    appendChunk(records[0]!, document.body);
    const scope = client.scopes.get(0)!;
    const readMap = client.get(scope, 0) as Map<unknown, unknown>;
    const readSet = client.get(scope, 1) as Set<unknown>;
    expect([...readMap.keys()]).toEqual([readMap, null, '</s>', 'b']);
    expect(readMap.get(readMap)).toBe(1);
    expect(readMap.get('b')).toBe(readMap);
    expect([...readSet]).toEqual([readSet, 'x']);
    const readObject = client.get(scope, 2) as Record<string, unknown>;
    expect(Object.keys(readObject)).toEqual(['p0', 'p1']);
    expect(readObject.p0).toBe(readObject);
    client.dispose();
  });

  it('runs no callback of an element that left the page with its scope', async () => {
    document.body.innerHTML = '';
    vi.resetModules();
    const client = await import('../src/runtime/client.ts');
    const ran: unknown[] = [];
    client.init({
      load: async () => ({
        id: 'Test',
        props: {},
        g: {},
        c1: (scope: unknown) => ran.push(scope),
      }),
      listen: () => {},
    });
    // A `$client` callback for when the page is idle, whose page went before the browser was.
    const template = document.createElement('template');
    template.setAttribute('b-b', '9:0');
    await client.handle(template, 'Test#c1');
    expect(ran).toEqual([]);
    client.dispose();
  });

  it('settles promises from state records that arrive later', async () => {
    const { streamState } = await import('../src/runtime/server.ts');
    let settle!: (value: number) => void;
    const pending = new Promise<number>((done) => {
      settle = done;
    });
    const records: string[] = [];
    const done = streamState({ 0: { k: 1, m: 'Test', s: [pending] } }, (record) => {
      records.push(stateScript(record, records.length === 0, { define: records.length === 0 }));
    });
    expect(records).toHaveLength(1);
    show(records[0]!);

    vi.resetModules();
    const client = await import('../src/runtime/client.ts');
    client.init({
      load: async () => ({ id: 'Test', props: {}, g: {} }),
      listen: () => {},
    });
    // A read outside an update throws while the value is loading.
    expect(() => client.get(client.scopes.get(0)!, 0)).toThrow('still loading');

    settle(42);
    await done;
    expect(records).toHaveLength(2);
    appendChunk(records[1]!);
    // The slot holds the value once it arrives.
    await waitFor(() => expect(client.get(client.scopes.get(0)!, 0)).toBe(42));
    client.dispose();
  });

  describe('reads of a memo that is still streaming', () => {
    type Reads = unknown[][];
    const reads = (name?: string): Reads =>
      ((globalThis as { reads?: Reads }).reads ?? []).filter((read) => !name || read[0] === name);

    /** Renders a page whose memo waits for `release`, and shows it with the loader started. */
    async function streaming(name: string): Promise<{ finish: () => Promise<void> }> {
      (globalThis as { reads?: Reads }).reads = [];
      onTestFinished(() => {
        delete (globalThis as { reads?: Reads }).reads;
      });
      const server = await import(file(`${name}.brm.ts`));
      server.reset();
      const { html, state, pending } = await renderParts(server.default, {});
      show(html + state);
      await startLoader();
      return {
        async finish() {
          server.release('Ada');
          for await (const chunk of pending) {
            appendChunk(chunk);
          }
        },
      };
    }

    it('skips an effect that reads it, and runs the effect with the value once it lands', async () => {
      const { finish } = await streaming('streamedMemoReads');
      click(document.querySelector('.bump')!);
      await waitFor(() => expect(text('.bump')).toBe('1'));
      // The effect ran, read the promise and skipped.
      expect(reads()).toEqual([]);
      await finish();
      await waitFor(() => expect(reads()).toEqual([['effect', 1, 'Ada']]));
    });

    it('lets a handler check $isPending, and read the value once it lands', async () => {
      const { finish } = await streaming('streamedMemoReads');
      click(document.querySelector('.read')!);
      await waitFor(() => expect(reads('handler')).toEqual([['handler', 'pending']]));
      await finish();
      click(document.querySelector('.read')!);
      await waitFor(() =>
        expect(reads('handler')).toEqual([
          ['handler', 'pending'],
          ['handler', 'Ada'],
        ]),
      );
    });

    it('lets a handler wait for the first value with $resolve', async () => {
      const { finish } = await streaming('streamedMemoReads');
      click(document.querySelector('.wait')!);
      await new Promise((done) => setTimeout(done, 50));
      expect(reads('waited')).toEqual([]);
      await finish();
      await waitFor(() => expect(reads('waited')).toEqual([['waited', 'Ada']]));
    });

    it('runs a handler passed as a prop with its check in the parent', async () => {
      const { finish } = await streaming('streamedMemoParent');
      click(document.querySelector('.pick')!);
      await waitFor(() => expect(reads('pick')).toEqual([['pick', 'pending']]));
      await finish();
      click(document.querySelector('.pick')!);
      await waitFor(() =>
        expect(reads('pick')).toEqual([
          ['pick', 'pending'],
          ['pick', 'Ada'],
        ]),
      );
    });

    it('lets a child await and chain a promise prop before and after it settles', async () => {
      const { finish } = await streaming('promisePlain');
      click(document.querySelector('.await')!);
      click(document.querySelector('.then')!);
      click(document.querySelector('.bump')!);
      await new Promise((done) => setTimeout(done, 20));
      expect(reads('await')).toEqual([]);
      expect(text('.shown')).toBe('Loading');
      await finish();
      await waitFor(() => {
        expect(reads('await')).toEqual([['await', 'Ada']]);
        expect(reads('then')).toEqual([['then', 'Ada']]);
        expect(reads('effect')).toEqual([['effect', 1, 'Ada']]);
        expect(reads('client')).toEqual([['client', 'Ada']]);
      });
      expect(text('.shown')).toBe('Ada');
      // After it settled, the same reads give the value at once.
      click(document.querySelector('.await')!);
      click(document.querySelector('.then')!);
      await waitFor(() => {
        expect(reads('await')).toEqual([
          ['await', 'Ada'],
          ['await', 'Ada'],
        ]);
        expect(reads('then')).toHaveLength(2);
      });
    });

    // Only the slot of the prop is a plain promise: another scope that holds the same promise,
    // such as a signal, still gets the value when it lands.
    it.each([
      ['promiseSiblingChildFirst', 'kid'],
      ['promiseSiblingKidFirst', 'kid'],
      ['promisePassOn', 'parent'],
      ['promiseLate', 'kid'],
    ])('treats only the prop slot as a promise in %s', async (name, who) => {
      (globalThis as { reads?: Reads }).reads = [];
      onTestFinished(() => {
        delete (globalThis as { reads?: Reads }).reads;
        delete (globalThis as { later?: unknown }).later;
      });
      const server = await import(file(`${name}.brm.ts`));
      server.reset();
      const { html, state, pending } = await renderParts(server.default, {});
      show(html + state);
      await startLoader();
      server.release('Ada');
      for await (const chunk of pending) {
        appendChunk(chunk);
      }
      click(document.querySelector(`.${who}`)!);
      await waitFor(() => expect(reads(who)).toContainEqual([who, 1, 'Ada']));
      // The child still awaits its promise prop.
      click(document.querySelector('.await')!);
      await waitFor(() => expect(reads('await')).toEqual([['await', 'Ada']]));
    });

    it('reports no unhandled rejection when a browser-rendered child never reads its rejected promise prop', async () => {
      const unhandled: unknown[] = [];
      const onUnhandled = (error: unknown): void => {
        unhandled.push(error);
      };
      process.on('unhandledRejection', onUnhandled);
      onTestFinished(() => {
        process.off('unhandledRejection', onUnhandled);
      });
      const server = await import(file('promiseRejectBrowser.brm.ts'));
      const { html, state, pending } = await renderParts(server.default, {});
      show(html + state);
      for await (const chunk of pending) {
        appendChunk(chunk);
      }
      await startLoader();
      click(document.querySelector('.show')!);
      await waitFor(() => expect(document.querySelector('.await')).not.toBeNull());
      await new Promise((done) => setTimeout(done, 100));
      expect(unhandled).toEqual([]);
    });

    // In production the state carries a generic error, not the real one.
    it.each([
      [true, 'Nope'],
      [false, 'The page could not compute a value'],
    ])(
      'rejects a streamed promise prop in a handler, with no unhandled rejection (dev %s)',
      async (dev, message) => {
        const unhandled: unknown[] = [];
        const onUnhandled = (error: unknown): void => {
          unhandled.push(error);
        };
        process.on('unhandledRejection', onUnhandled);
        onTestFinished(() => {
          process.off('unhandledRejection', onUnhandled);
        });
        (globalThis as { reads?: Reads }).reads = [];
        onTestFinished(() => {
          delete (globalThis as { reads?: Reads }).reads;
        });
        const server = await import(file('promiseReject.brm.ts'));
        server.reset();
        const { html, state, pending } = await renderParts(server.default, {}, { dev });
        show(html + state);
        await startLoader();
        click(document.querySelector('.await')!);
        server.reject('Nope');
        for await (const chunk of pending) {
          appendChunk(chunk);
        }
        await waitFor(() => expect(reads('await')).toEqual([['await', message]]));
        await new Promise((done) => setTimeout(done, 50));
        expect(unhandled).toEqual([]);
      },
    );

    it('reports no unhandled rejection when nobody reads a rejected promise prop', async () => {
      const unhandled: unknown[] = [];
      const onUnhandled = (error: unknown): void => {
        unhandled.push(error);
      };
      process.on('unhandledRejection', onUnhandled);
      onTestFinished(() => {
        process.off('unhandledRejection', onUnhandled);
      });
      const server = await import(file('promiseReject.brm.ts'));
      server.reset();
      const { html, state, pending } = await renderParts(server.default, {});
      show(html + state);
      await startLoader();
      server.reject('Nope');
      for await (const chunk of pending) {
        appendChunk(chunk);
      }
      await new Promise((done) => setTimeout(done, 50));
      expect(unhandled).toEqual([]);
    });

    it('shows the #catch body when the memo of a promise prop rejects', async () => {
      await resume('promiseCatchParent', {});
      expect(text('.name')).toBe('User 1');
      click(document.querySelector('.next')!);
      await waitFor(() => expect(text('.caught')).toBe('Caught Error: No user 2'));
    });

    it('lets a child that the browser renders await and chain a promise prop', async () => {
      (globalThis as { reads?: Reads }).reads = [];
      onTestFinished(() => {
        delete (globalThis as { reads?: Reads }).reads;
      });
      const server = await import(file('promiseBrowser.brm.ts'));
      const { html, state, pending } = await renderParts(server.default, {});
      show(html + state);
      for await (const chunk of pending) {
        appendChunk(chunk);
      }
      await startLoader();
      click(document.querySelector('.show')!);
      await waitFor(() => expect(document.querySelector('.await')).not.toBeNull());
      click(document.querySelector('.await')!);
      click(document.querySelector('.then')!);
      await waitFor(() => {
        expect(reads('await')).toEqual([['await', 'Ada']]);
        expect(reads('then')).toEqual([['then', 'Ada']]);
      });
      click(document.querySelector('.await')!);
      await waitFor(() => expect(reads('await')).toHaveLength(2));
    });

    it.each([
      ['promiseMemoBrowser', '.shown', 'Ada'],
      ['promiseMemoBrowserReject', '.caught', 'Caught Error: Nope'],
    ])(
      'loads a memo in a child that the browser renders, in %s',
      async (name, selector, expected) => {
        const server = await import(file(`${name}.brm.ts`));
        const { html, state, pending } = await renderParts(server.default, {});
        show(html + state);
        for await (const chunk of pending) {
          appendChunk(chunk);
        }
        await startLoader();
        click(document.querySelector('.show')!);
        await waitFor(() => expect(text(selector)).toBe(expected));
      },
    );

    it('shows a pending memo of a promise prop as empty text and no attribute in a browser-rendered child', async () => {
      const server = await import(file('promiseMemoAttr.brm.ts'));
      const { html, state, pending } = await renderParts(server.default, {});
      show(html + state);
      for await (const chunk of pending) {
        appendChunk(chunk);
      }
      await startLoader();
      click(document.querySelector('.show')!);
      // The block holds its new body until the memo settles, as the server waits for it.
      await waitFor(() => expect(document.querySelector('.shown')).not.toBeNull());
      expect(text('.shown')).toBe('Ada');
      expect(document.querySelector('.shown')!.getAttribute('data-name')).toBe('Ada');
    });

    it('shows a pending memo of a promise prop as empty text in a textarea', async () => {
      const server = await import(file('promiseMemoArea.brm.ts'));
      const { html, state, pending } = await renderParts(server.default, {});
      show(html + state);
      for await (const chunk of pending) {
        appendChunk(chunk);
      }
      await startLoader();
      click(document.querySelector('.show')!);
      // The block holds its new body until the memo settles, as the server waits for it.
      await waitFor(() => expect(document.querySelector('textarea')).not.toBeNull());
      expect(document.querySelector('textarea')!.value).toBe('Ada');
    });

    it('shows a settled memo of a promise prop in a textarea when its code loads late', async () => {
      const server = await import(file('promiseMemoArea.brm.ts'));
      const { html, state, pending } = await renderParts(server.default, {});
      show(html + state);
      for await (const chunk of pending) {
        appendChunk(chunk);
      }
      await startLoader({ all: 300 });
      click(document.querySelector('.show')!);
      await waitFor(() => expect(document.querySelector('textarea')).not.toBeNull());
      expect(document.querySelector('textarea')!.value).toBe('Ada');
    });

    it('passes a promise that is not a loading memo to a handler as a value', async () => {
      await streaming('streamedMemoParent');
      click(document.querySelector('.hold')!);
      await waitFor(() => expect(text('.held')).toBe('Held'));
      click(document.querySelector('.held')!);
      await waitFor(() => expect(reads('held')).toEqual([['held', true]]));
    });
  });

  describe('reads that the compiler cannot check', () => {
    /** A page whose first scope holds a slot that the server still streams. */
    async function streamed(): Promise<{
      client: typeof ClientApi;
      settle: (value: number) => Promise<void>;
    }> {
      const { streamState } = await import('../src/runtime/server.ts');
      let release!: (value: number) => void;
      const promise = new Promise<number>((done) => {
        release = done;
      });
      const records: string[] = [];
      const done = streamState({ 0: { k: 1, m: 'Test', s: [promise] } }, (record) => {
        records.push(stateScript(record, records.length === 0, { define: records.length === 0 }));
      });
      show(records[0]!);
      vi.resetModules();
      const client = await import('../src/runtime/client.ts');
      client.init({
        load: async () => ({
          id: 'Test',
          props: {},
          g: {},
          c1: (scope: never) => client.get(scope, 0),
        }),
        listen: () => {},
      });
      onTestFinished(() => client.dispose());
      return {
        client,
        async settle(value) {
          release(value);
          await done;
          appendChunk(records[1]!);
        },
      };
    }

    it('throws into a handler that reads a memo with no value yet, and reads it after', async () => {
      const { client, settle } = await streamed();
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      const button = document.createElement('button');
      button.setAttribute('b-b', '0:0');
      document.body.append(button);
      await client.handle(button, 'Test#c1');
      await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
      expect(String(errors.mock.calls[0]![0])).toContain('await $resolve(memo)');
      await settle(42);
      await waitFor(() => expect(client.get(client.scopes.get(0)!, 0)).toBe(42));
      await client.handle(button, 'Test#c1');
      await new Promise((done) => setTimeout(done, 50));
      expect(errors).toHaveBeenCalledTimes(1);
    });

    it('throws into a $client callback that reads it', async () => {
      const { client } = await streamed();
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      const scope = client.scopes.get(0)!;
      client.effect(scope, 'c', () => client.get(scope, 0), true);
      await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
      expect(String(errors.mock.calls[0]![0])).toContain('await $resolve(memo)');
    });

    it('skips an effect that reads it, and runs it once when the value lands', async () => {
      const { client, settle } = await streamed();
      const scope = client.scopes.get(0)!;
      const seen: unknown[] = [];
      const run = (): unknown => seen.push(client.get(scope, 0));
      // The effect reaches the memo through a function, so no compiled input runs it again.
      client.effect(scope, 'e', run);
      expect(seen).toEqual([]);
      await settle(42);
      await waitFor(() => expect(seen).toEqual([42]));
      await new Promise((done) => setTimeout(done, 50));
      expect(seen).toEqual([42]);
    });

    it('throws into code that reads after an await', async () => {
      const { client } = await streamed();
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      const scope = client.scopes.get(0)!;
      const late = async (): Promise<unknown> => {
        await Promise.resolve();
        return client.get(scope, 0);
      };
      await expect(late()).rejects.toThrow('await $resolve(memo)');
    });

    it('runs an effect again when the promise it skipped rejects, so the error reaches #try', async () => {
      const { client } = await streamed();
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      const reason = new Error('Rejected');
      const failing = Promise.reject(reason);
      const id = client.createScope(1, undefined, undefined);
      client.setSlots(id, [failing]);
      const scope = client.scopes.get(id)!;
      client.effect(scope, 'e', () => client.get(scope, 0));
      await waitFor(() => expect(errors).toHaveBeenCalledWith(reason));
    });

    it('keeps the value of a newer load when the state record arrives before it settles', async () => {
      const { client, settle } = await streamed();
      const scope = client.scopes.get(0)!;
      let load!: (value: number) => void;
      client.asyncMemo(
        scope,
        0,
        new Promise<number>((done) => {
          load = done;
        }),
      );
      await settle(1);
      await new Promise((done) => setTimeout(done, 50));
      // The record of the old load does not land after the source changed.
      expect(() => client.get(scope, 0)).toThrow('await $resolve(memo)');
      load(2);
      await waitFor(() => expect(client.get(scope, 0)).toBe(2));
    });

    it('keeps the value of a newer load that settled before the state record arrives', async () => {
      const { client, settle } = await streamed();
      const scope = client.scopes.get(0)!;
      client.asyncMemo(scope, 0, Promise.resolve(2));
      await waitFor(() => expect(client.get(scope, 0)).toBe(2));
      await settle(1);
      await new Promise((done) => setTimeout(done, 50));
      expect(client.get(scope, 0)).toBe(2);
    });

    it('passes a promise that is not a loading memo to a handler as a value', async () => {
      const { client } = await streamed();
      const scope = client.scopes.get(0)!;
      const held = Promise.resolve(1);
      // A write in the browser makes it a plain value, not one the page knows is loading.
      client.set(scope, 0, held);
      expect(client.get(scope, 0)).toBe(held);
      const button = document.createElement('button');
      button.setAttribute('b-b', '0:0');
      document.body.append(button);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      await client.handle(button, 'Test#c1');
      await new Promise((done) => setTimeout(done, 50));
      expect(errors).not.toHaveBeenCalled();
    });
  });

  describe('$resolve', () => {
    type Reads = unknown[][];
    const reads = (name: string): Reads =>
      ((globalThis as { reads?: Reads }).reads ?? []).filter((read) => read[0] === name);

    async function page(): Promise<void> {
      (globalThis as { reads?: Reads }).reads = [];
      onTestFinished(() => {
        delete (globalThis as { reads?: Reads }).reads;
      });
      vi.resetModules();
      const server = await import(file('resolveMemo.brm.ts'));
      const runtime = await import('../src/runtime/server.ts');
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
        runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init)),
      );
      const { html, state } = await runtime.render(server.default, {}, { dev: true });
      show(html + state);
      await startLoader();
    }
    const press = (name: string): void => click(document.querySelector(`.${name}`)!);

    it('rejects and drops its waiter when the component leaves the page', async () => {
      (globalThis as { reads?: Reads }).reads = [];
      onTestFinished(() => {
        delete (globalThis as { reads?: Reads }).reads;
      });
      vi.resetModules();
      const server = await import(file('resolveGone.brm.ts'));
      const child = await import(file('ResolveGoneChild.brm.ts'));
      const runtime = await import('../src/runtime/server.ts');
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
        runtime.handleRequest(child.rpc, new Request(`http://localhost${url}`, init)),
      );
      const { html, state } = await runtime.render(server.default, {});
      show(html + state);
      await startLoader();
      const { waiters } = await import('../src/runtime/client/state.ts');
      press('show');
      await waitFor(() => expect(document.querySelector('.ask')).not.toBeNull());
      press('ask');
      await waitFor(() => expect(waiters.size).toBe(1));
      press('hide');
      await waitFor(() => expect(reads('gone')).toEqual([['gone', 'AbortError']]));
      expect(waiters.size).toBe(0);
    });

    it('resolves at once with the value of a settled memo', async () => {
      await page();
      press('ask');
      await waitFor(() => expect(reads('ask')).toEqual([['ask', 'A']]));
    });

    it('waits for the load that the new inputs start', async () => {
      await page();
      press('write');
      await waitFor(() => expect(reads('writeAndAsk')).toEqual([['writeAndAsk', 'B']]));
      expect(text('.result')).toBe('B');
    });

    it('waits for the load of the current inputs when they change while it waits', async () => {
      await page();
      press('slow');
      press('b');
      press('ask');
      // The load of "b" is in flight when the inputs change again.
      await new Promise((done) => setTimeout(done, 20));
      press('c');
      await waitFor(() => expect(reads('ask')).toEqual([['ask', 'C']]));
    });

    it('rejects with the error of the memo', async () => {
      await page();
      press('bad');
      await new Promise((done) => setTimeout(done, 10));
      press('guarded');
      await waitFor(() => expect(reads('guarded error')).toHaveLength(1));
      expect(String(reads('guarded error')[0]![1])).toContain('The server function failed');
    });

    it('rejects on a timeout, and on an abort', async () => {
      await page();
      press('slow');
      press('b');
      press('timeout');
      await waitFor(() => expect(reads('timeout')).toHaveLength(1));
      press('abort');
      await waitFor(() => expect(reads('abort')).toEqual([['abort', 'Stopped']]));
    });
  });

  it('reads a memo created in the browser as pending until its first load lands', async () => {
    (globalThis as { reads?: unknown[][] }).reads = [];
    onTestFinished(() => {
      delete (globalThis as { reads?: unknown[][] }).reads;
    });
    vi.resetModules();
    const server = await import(file('streamedMemoBrowser.brm.ts'));
    const child = await import(file('StreamedMemoChild.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    // The first call waits for the test, so the memo stays pending however long the page takes.
    let land!: () => void;
    let gate: Promise<void> | undefined = new Promise<void>((done) => {
      land = done;
    });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const first = gate;
      gate = undefined;
      await first;
      return runtime.handleRequest(child.rpc, new Request(`http://localhost${url}`, init));
    });
    const { html, state } = await runtime.render(server.default, {});
    show(html + state);
    await startLoader();
    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelector('.read')).not.toBeNull());
    click(document.querySelector('.read')!);
    const reads = (): unknown[][] => (globalThis as { reads?: unknown[][] }).reads!;
    await waitFor(() => expect(reads()).toContainEqual(['handler', 'pending']));
    // The first load lands, without a change that computes the memo.
    land();
    await waitFor(() => {
      click(document.querySelector('.read')!);
      expect(reads()).toContainEqual(['handler', 'Ada']);
    });
    // A change loads again. The effect skips the read of the promise and runs with the value.
    click(document.querySelector('.rename')!);
    await waitFor(() => expect(reads()).toContainEqual(['effect', 'Grace']));
    // No read got the promise.
    for (const [, value] of reads()) {
      expect(value).not.toBeInstanceOf(Promise);
    }
  }, 15000);

  it('moves the IDs of a page whose records start elsewhere, and settles its promises', async () => {
    const { streamState } = await import('../src/runtime/server.ts');
    let settle!: (value: number) => void;
    const pending = new Promise<number>((done) => {
      settle = done;
    });
    const records: string[] = [];
    const done = streamState({ 0: { k: 1, m: 'Test', s: [pending] } }, (record) => {
      records.push(stateScript(record, records.length === 0, { define: records.length === 0 }));
    });
    show(moved(records[0]!));

    vi.resetModules();
    const client = await import('../src/runtime/client.ts');
    // Navigation marked the records, so the core reads them with this module.
    await (
      await import('../src/runtime/client-routes.ts')
    ).ready;
    client.init({
      load: async () => ({ id: 'Test', props: {}, g: {} }),
      listen: () => {},
    });
    expect(client.scopes.get(0)).toBeUndefined();
    expect(() => client.get(client.scopes.get(5)!, 0)).toThrow('still loading');

    settle(42);
    await done;
    // Reading this record threw before, as an uncaught error that fails the run.
    appendChunk(moved(records[1]!));
    await waitFor(() => expect(client.get(client.scopes.get(5)!, 0)).toBe(42));
    client.dispose();
  });

  it('swaps in #loading bodies that stream after the page', async () => {
    const server = await import(file('loading.brm.ts'));
    const { html, state, pending } = await renderParts(server.default, {});
    show(html + state);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    expect(text('.fallback')).toBe('Loading');

    server.release('Ada');
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    expect(document.querySelector('.fallback')).toBeNull();
    expect(text('.greeting')).toBe('Hello Ada');
    expect(document.querySelector('template[b-l]')).toBeNull();

    // The streamed body resumes, and updates with the rest of the page.
    click(document.querySelector('.inner')!);
    await waitFor(() => expect(text('.inner')).toBe('1'));
    expect(text('.outer')).toBe('1');
  });

  it('resumes a #loading body that rendered in place, with the rest of the page', async () => {
    const server = await import(file('awaited.brm.ts'));
    const render = renderParts(server.default, {});
    server.release('first', 'Ada');
    server.release('second', 'Grace');
    // The third memo starts once the run of the first two has settled.
    await new Promise((done) => setTimeout(done, 0));
    server.release('third', 'Alan');
    const { html, state } = await render;
    show(html + state);
    await startLoader();
    expect(document.querySelector('.fallback')).toBeNull();
    expect(text('.third')).toBe('Alan 0 users');

    click(document.querySelector('.inner')!);
    await waitFor(() => expect(text('.inner')).toBe('1'));
    expect(text('.third')).toBe('Alan 1 users');
  });

  it('resumes a page whose #loading body rendered in order', async () => {
    const server = await import(file('loading.brm.ts'));
    server.release('Ada');
    const { html, state } = await renderParts(server.default, {}, { inOrder: true });
    show(html + state);
    await startLoader();
    expect(text('.greeting')).toBe('Hello Ada');
    click(document.querySelector('.inner')!);
    await waitFor(() => expect(text('.inner')).toBe('1'));
    expect(text('.outer')).toBe('1');
  });

  it('scopes styles and updates style variables', async () => {
    await resume('styled', {});
    expect(document.querySelectorAll('style[b-style]')).toHaveLength(1);
    const first = document.querySelector<HTMLElement>('.note')!;
    expect(first.style.getPropertyValue('--s-9wx0az-0')).toBe('blue');
    expect(first.style.getPropertyValue('padding')).toBe('1px');
    expect(first.querySelector('b')!.getAttribute('style')).toBeNull();

    click(document.querySelector('button')!);
    await waitFor(() => expect(first.style.getPropertyValue('--s-9wx0az-0')).toBe('red'));
    expect(first.style.getPropertyValue('--s-9wx0az-1')).toBe('20px');
    // The block that the client renders gets the current values.
    const big = document.querySelector<HTMLElement>('.big')!;
    expect(big.style.getPropertyValue('--s-9wx0az-0')).toBe('red');
    expect(big.hasAttribute('b-c-9wx0az')).toBe(true);
  });

  it('updates the style variables of an element in children that the browser renders', async () => {
    await resume('liveStyleChildren', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.x')).not.toBeNull());
    const span = document.querySelector<HTMLElement>('.x')!;
    expect(span.getAttribute('b-v')).not.toContain('[object');
    expect(span.getAttribute('style')).toContain('10px');
    click(document.querySelector('.wider')!);
    await waitFor(() => expect(span.getAttribute('style')).toContain('20px'));
  });

  it('updates the style variables of a row that the browser adds to a #for', async () => {
    await resume('liveStyleRows', {});
    click(document.querySelector('.add')!);
    await waitFor(() => expect(document.querySelector('.row')).not.toBeNull());
    const row = document.querySelector<HTMLElement>('.row')!;
    expect(row.getAttribute('b-v')).not.toContain('[object');
    click(document.querySelector('.wider')!);
    await waitFor(() => expect(row.getAttribute('style')).toContain('20px'));
  });

  it('adds the stylesheet when the client renders a component first', async () => {
    vi.resetModules();
    const render = await import(file('styled.brm.render.ts'));
    document.head.innerHTML = '';
    render.default({});
    render.default({});
    expect(document.head.querySelectorAll('style[b-style="Styled_9wx0az"]')).toHaveLength(1);
  });

  it('renders portals at the end of the page and into targets', async () => {
    await resume('portal', {});
    // The server writes portal content after the rest of the page.
    expect(document.querySelector('.host')!.textContent!.trim()).toBe('');
    expect(document.body.lastElementChild?.matches('script, p.note')).toBe(true);
    expect(text('p.note')).toBe('Always here');
    // A portal into a target renders when the page loads.
    await waitFor(() => expect(text('#target .targeted')).toBe('In the target'));

    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('body > dialog.modal')).not.toBeNull());
    expect(document.querySelector('.host dialog')).toBeNull();

    // Content in a portal resumes, and goes away with its block.
    click(document.querySelector('.close')!);
    await waitFor(() => expect(document.querySelector('dialog')).toBeNull());
  });

  it('changes lists with $produce', async () => {
    await resume('produce', {});
    const [first, second] = document.querySelectorAll('li');
    click(second!);
    await waitFor(() => expect(second!.className).toBe('done'));
    expect(text('p')).toBe('1 done');
    expect(first!.getAttribute('class')).toBeNull();

    click(document.querySelector('.add')!);
    await waitFor(() => expect(document.querySelectorAll('li')).toHaveLength(3));
    // Items that stay keep their elements.
    expect(document.querySelectorAll('li')[0]).toBe(first);
    expect(document.querySelectorAll('li')[1]).toBe(second);
    expect(text('li:last-child')).toBe('New');
  });

  describe('a #for with repeated keys', () => {
    async function apply(list: number[]): Promise<void> {
      const input = document.querySelector<HTMLInputElement>('.in')!;
      input.value = JSON.stringify(list);
      click(document.querySelector('.apply')!);
      await waitFor(() => expect(document.querySelectorAll('li.row').length).toBe(list.length));
    }

    const rows = (): string =>
      [...document.querySelectorAll('li.row')].map((li) => li.textContent).join();

    it.each([
      ['applying the same list', [0, 0], [[0, 0]]],
      ['growing a key', [1, 1], [[1, 1, 1]]],
      ['shrinking a key', [1, 1, 1], [[1, 1]]],
      ['dropping a copy', [0, 0], [[0]]],
      ['mixed keys', [1, 2, 1], [[2, 1, 1, 3], [1]]],
    ] as [string, number[], number[][]][])(
      'keeps one row per occurrence when %s, on a resumed page',
      async (_name, start, steps) => {
        await resume('repeatKeys', { start });
        for (const list of steps) {
          await apply(list);
          expect(rows()).toBe(list.join());
        }
      },
    );

    it('gives the first old row of a key to the first new occurrence', async () => {
      await resume('repeatKeys', { start: [1, 1, 1] });
      const before = [...document.querySelectorAll('li.row')];
      await apply([1, 1]);
      const after = document.querySelectorAll('li.row');
      expect(after[0]).toBe(before[0]);
      expect(after[1]).toBe(before[1]);
    });

    it('keeps one row per occurrence when the browser renders the first list', async () => {
      await resume('repeatKeys', { start: [] });
      await apply([2, 2]);
      await apply([2, 2]);
      expect(rows()).toBe('2,2');
      await apply([2, 2, 2]);
      expect(rows()).toBe('2,2,2');
      await apply([2]);
      expect(rows()).toBe('2');
    });
  });

  it('changes a map and a set with $produce', async () => {
    await resume('produceMap', {});
    expect(text('.size')).toBe('1 tags');
    click(document.querySelector('.add')!);
    await waitFor(() => expect(text('.size')).toBe('2 tags'));
    click(document.querySelector('.finish')!);
    await waitFor(() => expect(text('.done')).toBe('1 done, 1 ids'));
  });

  // A write runs the memos it reaches in the order they are declared, each once, then
  // the bindings, each once. A child gets every new prop before its memos compute.
  describe('updates of a signal and a memo of it', () => {
    it('computes a memo that reads both once', async () => {
      await resume('diamond', {});
      clearRuns();
      click(document.querySelector('.add')!);
      await waitFor(() => expect(text('.label')).toBe('2 + 4 of 4'));
      expect(runsOf('sum')).toEqual(['sum 2 + 4']);
    });

    it('computes a memo of that memo once', async () => {
      await resume('diamond', {});
      clearRuns();
      click(document.querySelector('.add')!);
      await waitFor(() => expect(text('.label')).toBe('2 + 4 of 4'));
      expect(runsOf('label')).toEqual(['label 2 + 4 of 4']);
    });

    it('runs a binding that reads both once', async () => {
      await resume('diamond', {});
      clearRuns();
      click(document.querySelector('.add')!);
      await waitFor(() => expect(text('.both')).toBe('2 4'));
      expect(runsOf('both')).toEqual(['both 2 4']);
    });

    it('computes a memo of a child that gets both as props once', async () => {
      await resume('diamond', {});
      clearRuns();
      click(document.querySelector('.grow')!);
      await waitFor(() => expect(text('.shout')).toBe('C'));
      expect(runsOf('shout')).toEqual(['shout 3 2']);
    });

    it('gives a child the new list with the new index', async () => {
      await resume('diamond', {});
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      click(document.querySelector('.grow')!);
      await waitFor(() => expect(text('.shout')).toBe('C'));
      // The update code has loaded, so the write runs its updates at once. The index
      // reaches the child first, and its memo reads past the end of the old list.
      click(document.querySelector('.grow')!);
      await vi.waitFor(() => expect(text('.shout')).toBe('D'), { timeout: 500 });
      expect(errors).not.toHaveBeenCalled();
    });

    it('gives a child a value through a context and another through a prop of a child between', async () => {
      await resume('diamondContext', {});
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      clearRuns();
      click(document.querySelector('.grow')!);
      await vi.waitFor(() => expect(text('.pick')).toBe('c'), { timeout: 500 });
      expect(runsOf('pick')).toEqual(['pick 3 2']);
      click(document.querySelector('.grow')!);
      await vi.waitFor(() => expect(text('.pick')).toBe('d'), { timeout: 500 });
      expect(errors).not.toHaveBeenCalled();
    });

    it('gives children inserted into a provider the new context with the new prop', async () => {
      await resume('diamondChildren', {});
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      const steps: [string, string, string][] = [
        ['.grow', 'D', 'kidPick 4 3'],
        ['.grow', 'E', 'kidPick 5 4'],
        ['.cut', 'D', 'kidPick 4 3'],
        ['.cut', 'C', 'kidPick 3 2'],
      ];
      for (const [button, shown, run] of steps) {
        clearRuns();
        click(document.querySelector(button)!);
        // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
        await vi.waitFor(() => expect(text('.kid-pick')).toBe(shown), { timeout: 500 });
        expect(runsOf('kidPick')).toEqual([run]);
      }
      expect(errors).not.toHaveBeenCalled();
    });

    it('computes the memo of a template that a shallower component renders after the memos it reads', async () => {
      await resume('diamondLift', {});
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      click(document.querySelector('.lift')!);
      await vi.waitFor(() => expect(text('.lift-pick')).toBe('C'), { timeout: 500 });
      const steps: [string, string][] = [
        ['B', 'liftPick 2 1'],
        ['A', 'liftPick 1 0'],
      ];
      for (const [shown, run] of steps) {
        clearRuns();
        click(document.querySelector('.cut')!);
        // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
        await vi.waitFor(() => expect(text('.lift-pick')).toBe(shown), { timeout: 500 });
        expect(runsOf('liftPick')).toEqual([run]);
      }
      expect(errors).not.toHaveBeenCalled();
    });

    it('computes a memo of a child once when it writes a bound prop that the parent passes back a memo of', async () => {
      await resume('diamondBind', {});
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      clearRuns();
      click(document.querySelector('.cut')!);
      await vi.waitFor(() => expect(text('.last')).toBe('A'), { timeout: 500 });
      expect(text('.text')).toBe('a');
      expect(runsOf('lastChar')).toEqual(['lastChar a 1']);
      expect(errors).not.toHaveBeenCalled();
    });
  });

  it('shares the module script between a resumed component and one that the browser renders', async () => {
    await resume('moduleBoxHost', {});
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('.box')).toBe('0:1'));
    click(document.querySelector('.show')!);
    await waitFor(() => expect(texts('.box')).toEqual(['0:1', '1:0']));
    click(document.querySelectorAll('.inc')[1]!);
    await waitFor(() => expect(texts('.box')).toEqual(['0:1', '1:2']));
  });

  it('shares the module script between components that only the browser renders', async () => {
    await resume('moduleBoxLateHost', {});
    click(document.querySelector('.first')!);
    await waitFor(() => expect(texts('.box')).toEqual(['0:0']));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(texts('.box')).toEqual(['0:1']));
    click(document.querySelector('.second')!);
    await waitFor(() => expect(texts('.box')).toEqual(['0:1', '1:0']));
  });

  it('shares a module script that exports a list, and gives the importer the value', async () => {
    await resume('moduleListHost', {});
    expect(text('.imported')).toBe('1');
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.list')).toBe('1:1'));
    click(document.querySelector('.show')!);
    await waitFor(() => expect(texts('.list')).toEqual(['1:1', '1:0']));
    click(document.querySelectorAll('.bump')[1]!);
    await waitFor(() => expect(texts('.list')).toEqual(['1:1', '1:2']));
  });

  it('loads the code of the components on the page when it starts', async () => {
    await resume('disclosure', {});
    const id = 'Disclosure_104dejl';
    // The module loads without an event, with every part, also of the button in the closed #if.
    await waitFor(() => expect(loadedParts).toEqual([id]));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(text('.count')).toBe('0'));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('.count')).toBe('1'));
    expect(text('.seen')).toBe('0');
  });

  it('keeps a preference in a cookie, which the server reads for the first render', async () => {
    const server = await import(file('preference.brm.ts'));
    const request = new Request('http://localhost/');
    // The DOM environment drops `cookie` from the headers that a request is made with.
    request.headers.set('cookie', 'theme=dark');
    const { html, state } = await renderParts(server.default, {}, { request });
    expect(html).toContain('data-theme="dark"');
    show(html + state);
    document.cookie = 'theme=; max-age=0; path=/';
    await startLoader();
    window.dispatchEvent(new Event('load'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The effect waits for a change, so loading the page writes no cookie.
    expect(document.cookie).not.toContain('theme=');
    click(document.querySelector('.toggle')!);
    await waitFor(() =>
      expect(document.querySelector('.page')!.getAttribute('data-theme')).toBe('light'),
    );
    await waitFor(() => expect(document.cookie).toContain('theme=light'));
  });

  it('writes a debounced value after a pause, and a throttled one at most once a wait', async () => {
    await resume('timing', {});
    const field = document.querySelector<HTMLInputElement>('.query')!;
    const type = (value: string): void => {
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    };
    // The server renders the value itself.
    expect(text('.settled')).toBe('');
    type('a');
    // The throttled value takes the first change at once, and the debounced one waits.
    await waitFor(() => expect(text('.sampled')).toBe('a'));
    expect(text('.settled')).toBe('');
    expect(text('.pending')).toBe('waiting');
    type('ab');
    type('abc');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(text('.sampled')).toBe('a');
    expect(text('.settled')).toBe('');
    // After the wait, both have the last value.
    await waitFor(() => expect(text('.sampled')).toBe('abc'));
    await waitFor(() => expect(text('.settled')).toBe('abc'));
    expect(text('.pending')).toBe('idle');
  });

  it('runs a visible $client callback when the element that it reads through ref comes into view', async () => {
    const observed: Element[] = [];
    let report: (() => void) | undefined;
    class InView {
      readonly callback: IntersectionObserverCallback;
      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element): void {
        observed.push(target);
        report = () =>
          this.callback(
            [{ target, isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('IntersectionObserver', InView);
    const server = await import(file('refVisible.brm.ts'));
    const { html } = await renderParts(server.default, {});
    expect(html).toMatch(
      /<template b-b="[\d:]+" b-client="visible=[^"]+" b-near="[\d:]+"><\/template>/,
    );
    await resume('refVisible', {});
    expect(observed).toEqual([document.querySelector('.chart')]);
    expect(text('.status')).toBe('Waiting');
    report!();
    await waitFor(() => expect(text('.status')).toBe('Drawn'));
    expect(document.querySelector<HTMLElement>('.chart')!.dataset.drawn).toBe('yes');
  });

  it('runs a visible $client callback when the element that a component forwards comes into view', async () => {
    const observed: Element[] = [];
    const reports: (() => void)[] = [];
    class InView {
      readonly callback: IntersectionObserverCallback;
      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element): void {
        observed.push(target);
        reports.push(() =>
          this.callback(
            [{ target, isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          ),
        );
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('IntersectionObserver', InView);
    const server = await import(file('refVisibleForward.brm.ts'));
    const { html } = await renderParts(server.default, {});
    expect(html).toMatch(/<template b-b="[\d:]+" b-client="visible=[^"]+" b-near="[\d]+\.\d+">/);
    expect(html.match(/ b-r="/g)?.length).toBe(2);
    await resume('refVisibleForward', {});
    // Each callback watches the button that is forwarded to it, not the heading.
    const buttons = [...document.querySelectorAll('.inner')];
    expect(buttons.length).toBe(2);
    expect(observed).toEqual(buttons);
    expect(text('.seen')).toBe('Waiting');
    expect(text('.passed')).toBe('Waiting');
    reports[0]!();
    await waitFor(() => expect(text('.seen')).toBe('BUTTON'));
    expect(text('.passed')).toBe('Waiting');
    reports[1]!();
    await waitFor(() => expect(text('.passed')).toBe('Relayed'));
  });

  it('marks a forwarded element that a relay renders inside a #loading body', async () => {
    const server = await import(file('refVisibleLoading.brm.ts'));
    const answer = (await handleRoute(
      { page: async () => server },
      new Request('http://localhost/'),
    ))!;
    const html = await answer.text();
    const near = /b-near="(\d+\.\d+)"/.exec(html)![1];
    expect(html).toContain('class="inner"');
    expect(html).toContain(` b-r="${near}"`);
  });

  it('marks a forwarded element for the caller only when a visible $client waits for it', async () => {
    const server = await import(file('refForward.brm.ts'));
    const { html } = await renderParts(server.default, {});
    expect(html).toContain('class="inner"');
    expect(html).not.toContain(' b-r=');
  });

  it('watches the first element after the markers of visible $client callbacks, not another marker', async () => {
    const observed: Element[] = [];
    class InView {
      readonly callback: IntersectionObserverCallback;
      constructor(callback: IntersectionObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element): void {
        observed.push(target);
        // A template has no box, so a browser never reports it in view.
        if (target.tagName !== 'TEMPLATE') {
          this.callback(
            [{ target, isIntersecting: true } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          );
        }
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('IntersectionObserver', InView);
    const server = await import(file('twoVisible.brm.ts'));
    await renderParts(server.default, {});
    await resume('twoVisible', {});
    expect(observed.map((element) => element.tagName)).toEqual(['P', 'P']);
    await waitFor(() => expect(text('.status')).toBe('first second'));
  });

  it('runs capture handlers first, keeps events that do not bubble on their target, and listens passively', async () => {
    const flags = new Map<string, unknown>();
    const add = document.addEventListener.bind(document);
    vi.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) => {
      flags.set(type, options);
      add(type, listener, options);
    });
    await resume('delegation', {});
    vi.mocked(document.addEventListener).mockRestore();
    // Only the types with prevent, and click and submit, need a listener that is not passive.
    expect(flags.get('click')).toEqual({ capture: true, passive: false });
    expect(flags.get('focus')).toEqual({ capture: true, passive: true });
    expect(flags.get('wheel')).toEqual({ capture: true, passive: false });

    click(document.querySelector('.inner')!);
    await waitFor(() => expect(text('.log')).toBe('outer capture, inner'));
    // Focus does not bubble, so the focus of the button does not reach the handler around it.
    document.querySelector('.inner')!.dispatchEvent(new FocusEvent('focus'));
    document.querySelector('.outer')!.dispatchEvent(new FocusEvent('focus'));
    const wheel = new WheelEvent('wheel', { bubbles: true, cancelable: true });
    document.querySelector('.wheel')!.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    await waitFor(() => expect(text('.log')).toBe('outer capture, inner, outer focus, wheel'));
  });

  it('prevents a click or a submit by a modifier written after load', async () => {
    await resume('cancelEvents', {});
    const button = document.querySelector('.go')!;
    const form = document.querySelector('.form')!;
    // The page is scanned already, and no entry prevented then.
    for (const [element, type] of [
      [button, 'click'],
      [form, 'submit'],
    ] as const) {
      element.setAttribute(
        'b-on',
        element.getAttribute('b-on')!.replace(`${type}=`, `${type}:prevent=`),
      );
      const event = new Event(type, { bubbles: true, cancelable: true });
      element.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    }
  });

  it('cancels a click or a submit inside an element with cancelWhen, before its handler runs', async () => {
    await resume('cancelEvents', {});
    const { cancelWhen } = await import('../src/runtime/events.ts');
    const form = document.querySelector('.form') as HTMLFormElement;
    const button = document.querySelector('.go')!;
    let cancel = true;
    // A type that scrolls cannot be cancelled.
    // @ts-expect-error scroll is not a cancelable type
    const never = () => cancelWhen(form, 'scroll', () => true);
    expect(never).toBeTypeOf('function');
    const remove = cancelWhen(form, 'submit', () => cancel);
    const removeClick = cancelWhen(form, 'click', () => cancel);
    // A listener that the page adds still runs, and reads that the event is cancelled.
    const seen: boolean[] = [];
    const read = (event: Event) => seen.push(event.defaultPrevented);
    window.addEventListener('click', read);
    const cancelled = new Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(cancelled);
    // A click on a child of the element is cancelled.
    const clicked = new Event('click', { bubbles: true, cancelable: true });
    button.dispatchEvent(clicked);
    await pause();
    window.removeEventListener('click', read);
    expect(cancelled.defaultPrevented).toBe(true);
    expect(clicked.defaultPrevented).toBe(true);
    expect(seen).toEqual([true]);
    expect(text('.log')).toBe('');
    // Without a true, the handlers run.
    cancel = false;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => expect(text('.log')).toBe('submit'));
    // The cleanup removes the check.
    cancel = true;
    remove();
    removeClick();
    const free = new Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(free);
    expect(free.defaultPrevented).toBe(false);
    await waitFor(() => expect(text('.log')).toBe('submit, submit'));
  });

  it('runs every check on the path, survives a check that throws, and sees changes during dispatch', async () => {
    await resume('cancelEvents', {});
    const { cancelWhen } = await import('../src/runtime/events.ts');
    const form = document.querySelector('.form') as HTMLFormElement;
    const button = document.querySelector('.go')!;
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    // An element of SVG inside the form, and a nested element inside the button.
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const inner = document.createElement('span');
    button.append(icon, inner);
    const calls: string[] = [];
    const removeInner = cancelWhen(button, 'click', () => {
      calls.push('inner');
      return false;
    });
    // A check that throws does not stop the checks around it.
    const removeThrow = cancelWhen(button, 'click', () => {
      calls.push('throws');
      throw new Error('check');
    });
    const removeOuter = cancelWhen(form, 'click', () => {
      calls.push('outer');
      removeLate();
      return true;
    });
    const removeLate = cancelWhen(form, 'click', () => {
      calls.push('late');
      return false;
    });
    const clicked = new Event('click', { bubbles: true, cancelable: true });
    icon.dispatchEvent(clicked);
    expect(clicked.defaultPrevented).toBe(true);
    expect(calls).toEqual(['inner', 'throws', 'outer']);
    expect(error).toHaveBeenCalledTimes(1);
    // A nested element of a submit form is cancelled by a check on the form.
    const removeSubmit = cancelWhen(form, 'submit', () => true);
    const submitted = new Event('submit', { bubbles: true, cancelable: true });
    inner.dispatchEvent(submitted);
    expect(submitted.defaultPrevented).toBe(true);
    // A check that throws alone cancels nothing, and the handler runs.
    removeOuter();
    removeSubmit();
    const free = new Event('click', { bubbles: true, cancelable: true });
    inner.dispatchEvent(free);
    expect(free.defaultPrevented).toBe(false);
    await waitFor(() => expect(text('.log')).toBe('click'));
    removeInner();
    removeThrow();
    error.mockRestore();
  });

  it('prevents only the keys that :prevent names, before the handler loads', async () => {
    const server = await import(file('preventKeys.brm.ts'));
    const { html } = await renderParts(server.default, {});
    expect(html).toContain('b-on="keydown:prevent(ArrowDown,ArrowUp,Space,Mod+ArrowUp,Mod+K,Z)=');
    await resume('preventKeys', {});
    // The first press is prevented at once, while the handler's code still loads.
    expect(press('ArrowDown').defaultPrevented).toBe(true);
    expect(press(' ').defaultPrevented).toBe(true);
    expect(press('Tab').defaultPrevented).toBe(false);
    // A key of an input method that composes text keeps its default.
    expect(press('ArrowDown', { isComposing: true }).defaultPrevented).toBe(false);
    expect(press('a').defaultPrevented).toBe(false);
    // A key alone leaves the shortcuts of the browser, such as Cmd+Left or Alt+Left, to it. Shift
    // does not count.
    expect(press('ArrowDown', { metaKey: true }).defaultPrevented).toBe(false);
    expect(press('ArrowDown', { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(press('ArrowDown', { altKey: true }).defaultPrevented).toBe(false);
    expect(press('ArrowDown', { shiftKey: true }).defaultPrevented).toBe(true);
    // `Mod+` names a key with Ctrl or Meta held, and only then.
    expect(press('ArrowUp', { metaKey: true }).defaultPrevented).toBe(true);
    expect(press('ArrowUp', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press('ArrowUp', { altKey: true }).defaultPrevented).toBe(false);
    // A letter after a modifier matches either case, as the browser sends `k` for Cmd+K.
    expect(press('k', { metaKey: true }).defaultPrevented).toBe(true);
    expect(press('k', { ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press('K', { ctrlKey: true, shiftKey: true }).defaultPrevented).toBe(true);
    expect(press('k', { altKey: true }).defaultPrevented).toBe(false);
    expect(press('k').defaultPrevented).toBe(false);
    // A letter alone keeps its case.
    expect(press('Z').defaultPrevented).toBe(true);
    expect(press('z').defaultPrevented).toBe(false);
    // The handler still runs for every key, the last of which is z.
    await waitFor(() => expect(text('.last')).toBe('z'));
  });

  it('runs a handler that a component passes on with a spread, in the scope of its owner', async () => {
    const server = await import(file('spreadHandlers.brm.ts'));
    const { html } = await renderParts(server.default, {});
    // The element's own handler, then the parent's, with the parent's scope and its wrapper.
    expect(html).toMatch(/b-on="click=Forward_\w+#h\d+ click:prevent=SpreadHandlers_\w+#h\d+@\d+"/);
    expect(html).toContain('title="Hello"');
    await resume('spreadHandlers', {});
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.querySelector('.forward')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(text('.log')).toBe('parent'));
    await waitFor(() => expect(text('.forward')).toBe('Go 1'));
  });

  it('writes the handlers of a spread again when they change, and keeps the own ones', async () => {
    await resume('spreadHandlerChange', {});
    const field = document.querySelector('.field')!;
    const enter = (): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      field.dispatchEvent(event);
      return event;
    };
    expect(enter().defaultPrevented).toBe(false);
    await waitFor(() => expect(text('.presses')).toBe('1'));
    click(field);
    await waitFor(() => expect(field.hasAttribute('data-guarded')).toBe(true));
    expect(field.getAttribute('b-on')).toMatch(/^click=\S+ keydown:prevent\(Enter\)=\S+@\d+$/);
    expect(enter().defaultPrevented).toBe(true);
    await waitFor(() => expect(text('.presses')).toBe('2'));
    // The element's own handler still runs, and the wrapper goes away again.
    click(field);
    await waitFor(() => expect(field.hasAttribute('data-guarded')).toBe(false));
    expect(enter().defaultPrevented).toBe(false);
  });

  it('runs handlers that a script makes with $handler, with their wrappers and arguments', async () => {
    const server = await import(file('scriptHandlers.brm.ts'));
    const { html } = await renderParts(server.default, {});
    expect(html).toMatch(/class="one" b-on="click:prevent=ScriptHandlers_\w+#h\d+@\d+"/);
    expect(html).toMatch(/class="add5" b-on="click=ScriptHandlers_\w+#h\d+@\d+@%5B5%5D"/);
    await resume('scriptHandlers', {});
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.querySelector('.one')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(text('.count')).toBe('1'));
    click(document.querySelector('.add5')!);
    await waitFor(() => expect(text('.count')).toBe('6'));
    click(document.querySelector('.add10')!);
    await waitFor(() => expect(text('.count')).toBe('16'));
  });

  it('passes on the handlers of spreads in markup that the browser renders', async () => {
    await resume('scriptHandlerList', {});
    click(document.querySelector('.add')!);
    click(document.querySelector('.add')!);
    await waitFor(() => expect(texts('.item')).toEqual(['a', 'item1', 'item2']));
    // A button that the browser rendered: its `$handler` with its argument and its wrapper.
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.querySelectorAll('.remove')[2]!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(texts('.item')).toEqual(['a', 'item1']));
    // A handler that the parent passed through the spread of a component the browser rendered.
    const forward = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.querySelectorAll('.forward')[1]!.dispatchEvent(forward);
    expect(forward.defaultPrevented).toBe(true);
    await waitFor(() => expect(text('.log')).toBe('item1'));
    click(document.querySelectorAll('.remove')[0]!);
    await waitFor(() => expect(texts('.item')).toEqual(['item1']));
  });

  it('removes the attributes that a spread drops, and keeps the element own', async () => {
    await resume('spreadUpdate', {});
    const target = document.querySelector('.target')!;
    expect(target.getAttribute('title')).toBe('Tip');
    // The class of the spread adds to the class of the element.
    expect(target.className).toBe('target tip');
    click(document.querySelector('.drop')!);
    await waitFor(() => expect(target.getAttribute('data-kind')).toBe('b'));
    expect(target.hasAttribute('title')).toBe(false);
    expect(target.id).toBe('fixed');
    expect(target.className).toBe('target');
    click(document.querySelector('.back')!);
    await waitFor(() => expect(target.getAttribute('title')).toBe('Again'));
    expect(target.hasAttribute('data-kind')).toBe(false);
  });

  it('keeps a spread that comes after an attribute when the attribute updates', async () => {
    await resume('spreadOrderTitlePage', {});
    const target = document.querySelector('[data-order=title]')!;
    expect(target.getAttribute('title')).toBe('z');
    click(document.querySelector('.order-bump')!);
    await waitFor(() => expect(text('.order-count')).toBe('1'));
    await new Promise((done) => setTimeout(done, 20));
    expect(target.getAttribute('title')).toBe('z');
    expect(target.className).toBe('x');
  });

  it('writes a promise attribute again when a later spread drops the same key', async () => {
    await resume('spreadOrderPromise', {});
    const target = document.querySelector('[data-order=promise]')!;
    expect(target.getAttribute('title')).toBe('p');
    click(document.querySelector('.order-bump')!);
    await waitFor(() => expect(target.getAttribute('title')).toBe('t'));
    click(document.querySelector('.order-bump')!);
    await waitFor(() => expect(text('.order-count')).toBe('2'));
    await waitFor(() => expect(target.getAttribute('title')).toBe('p'));
  });

  it('writes only the attribute that changed, not the others of the element', async () => {
    await resume('spreadOrderOthers', {});
    const target = document.querySelector('[data-order=others]')!;
    // Other code sets an attribute that the page also writes.
    target.setAttribute('data-a', 'dom');
    click(document.querySelector('.order-b')!);
    await waitFor(() => expect(target.getAttribute('data-b')).toBe('1'));
    expect(target.getAttribute('data-a')).toBe('dom');
  });

  it('adds the class of an attribute to the class of a spread when the spread updates', async () => {
    await resume('spreadOrderClass', {});
    const target = document.querySelector('[data-order=class]')!;
    expect(target.className).toBe('x');
    click(document.querySelector('.order-bump')!);
    await waitFor(() => expect(target.className).toBe('x y'));
  });

  it('passes handlers through a dynamic tag, also when it names a component', async () => {
    await resume('asPage', {});
    // The class of the caller adds to the class of the tag, for an element and for a component.
    expect(document.querySelector('.plain')!.className).toBe('as-button plain');
    expect(document.querySelector('.link')!.className.split(' ').toSorted()).toEqual([
      'as-button',
      'link',
    ]);
    click(document.querySelector('.plain')!);
    await waitFor(() => expect(text('.outer')).toBe('1'));
    await waitFor(() => expect(text('.plain-box .own')).toBe('1'));
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    document.querySelector('.link')!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(text('.outer')).toBe('2'));
    // The tag's own handler runs in the component that wrote it, not in the link.
    await waitFor(() => expect(text('.link-box .own')).toBe('1'));
  });

  // The `Select` spike of the headless UI components: a select made of generic parts that read
  // its context. `it.fails` marks what brumate cannot do yet, so a fix turns it into a failure.
  describe('Select spike', () => {
    it('gives parts that a caller passes as children the contexts of the component', async () => {
      const server = await import(file('spikePage.brm.ts'));
      const { html } = await renderParts(server.default, {});
      // Children render where the select inserts them, after it provides its context.
      expect(html).toMatch(/<span class="label" id="[^"]+"/);
      expect(html).toContain('aria-expanded="false"');
      // In the browser, the trigger opens the popover of its select, and the list chooses.
      await resume('spikePage', {});
      click(document.querySelector('.select .trigger')!);
      await waitFor(() => expect(document.querySelector('.popover')).not.toBeNull());
      expect(document.querySelector('.select .trigger')!.getAttribute('aria-expanded')).toBe(
        'true',
      );
      click(document.querySelectorAll('.option')[1]!);
      await waitFor(() => expect(text('.value')).toBe('Dog'));
      expect(document.querySelector('.popover')).toBeNull();
    });

    it('gives children that a component passes on the contexts of the component that inserts them', async () => {
      const server = await import(file('spikeWrapped.brm.ts'));
      const { html } = await renderParts(server.default, {});
      expect(html).toMatch(/<span class="label" id="[^"]+"/);
      expect(html).toContain('aria-expanded="false"');
      // In the browser, the trigger opens its select through the same context.
      await resume('spikeWrapped', {});
      click(document.querySelector('.trigger')!);
      await waitFor(() =>
        expect(document.querySelector('.trigger')!.getAttribute('aria-expanded')).toBe('true'),
      );
    });

    it('gives children that a component passes on its contexts in markup that the browser renders', async () => {
      await resume('spikeWrappedLater', {});
      click(document.querySelector('.show')!);
      await waitFor(() => expect(document.querySelector('.label')).not.toBeNull());
      expect(document.querySelector('.label')!.id).not.toBe('');
      expect(document.querySelector('.trigger')!.getAttribute('aria-expanded')).toBe('false');
      click(document.querySelector('.trigger')!);
      await waitFor(() =>
        expect(document.querySelector('.trigger')!.getAttribute('aria-expanded')).toBe('true'),
      );
    });

    it('gives children the contexts of the component in markup that the browser renders', async () => {
      await resume('spikeLater', {});
      click(document.querySelector('.show')!);
      await waitFor(() => expect(document.querySelector('.label')).not.toBeNull());
      expect(document.querySelector('.label')!.id).not.toBe('');
      expect(document.querySelector('.trigger')!.getAttribute('aria-expanded')).toBe('false');
      click(document.querySelector('.trigger')!);
      await waitFor(() => expect(document.querySelector('.popover')).not.toBeNull());
      click(document.querySelectorAll('.option')[0]!);
      await waitFor(() => expect(text('.value')).toBe('Cat'));
    });

    it('renders a #template prop with the values of the component that wrote it', async () => {
      await resume('spikeTemplateState', {});
      expect(text('.option:nth-child(1) .choice')).toBe('Pet Cat');
      click(document.querySelectorAll('.option')[0]!);
      await waitFor(() => expect(text('.option:nth-child(1) .choice')).toBe('Pet Cat *'));
      // The markup of the template updates with the values of the page too.
      click(document.querySelector('.mark')!);
      await waitFor(() => expect(text('.option:nth-child(1) .choice')).toBe('Pet Cat +'));
    });

    it('renders a #template prop again when the state it was given changes', async () => {
      const server = await import(file('spikeTemplate.brm.ts'));
      const { html } = await renderParts(server.default, {});
      expect(html).toContain('<b class="choice">');
      await resume('spikeTemplate', {});
      expect(text('.option:nth-child(2) .choice')).toBe('Dog');
      // The list calls the template of the page again, in the browser, with the new selection.
      click(document.querySelectorAll('.option')[1]!);
      await waitFor(() => expect(text('.option:nth-child(2) .choice')).toBe('Dog (picked)'));
      expect(text('.option:nth-child(1) .choice')).toBe('Cat');
    });

    it('gives the element of an as component the handlers of the part and of the caller', async () => {
      await resume('spikePage', {});
      const link = document.querySelector('.spike-link')!;
      const event = new MouseEvent('click', { bubbles: true, cancelable: true });
      link.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      await waitFor(() => expect(text('.spike-link')).toBe('Linked 1'));
    });

    it('merges a class of a spread with the class of the element', async () => {
      const server = await import(file('spikePage.brm.ts'));
      const { html } = await renderParts(server.default, {});
      // SpikeLink writes class="spike-link", and the spread of SpikeButton writes class="trigger".
      // The link has live props now, so it carries an anchor before its class.
      expect(html).toMatch(/<a [^>]*class="spike-link trigger"/);
    });
  });

  describe('the error of a #catch on the server', () => {
    const secrets = [
      'SECRET-message',
      'SECRET-cause',
      'SECRET-own-property',
      'SECRET-inner',
      'SECRET-string',
      'SECRET-object',
    ];

    async function page(kind: string, dev?: boolean): Promise<string> {
      const server = await import(file('catchLeak.brm.ts'));
      const { html, state } = await renderParts(server.default, { kind }, dev ? { dev } : {});
      return html + state;
    }

    it.each(['error', 'cause', 'class', 'aggregate', 'string', 'object'])(
      'keeps the details of a thrown %s out of the page in production',
      async (kind) => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        const result = await page(kind);
        for (const secret of secrets) {
          expect(result).not.toContain(secret);
        }
        expect(result).toContain('class="caught"');
        expect(result).toContain('The page could not render this part');
        // The stack of the safe error is empty, so no path of the server reaches the page.
        expect(result).toContain('<p class="stack"></p>');
        for (const leak of ['safeError', 'server.ts', process.cwd()]) {
          expect(result).not.toContain(leak);
        }
        // The real error is logged once.
        expect(log).toHaveBeenCalledTimes(1);
        log.mockRestore();
      },
    );

    it('shows the message of a ServerError in production, without logging it', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const result = await page('server');
      expect(result).toContain('Shown to visitors');
      expect(log).not.toHaveBeenCalled();
      log.mockRestore();
    });

    it('logs an error once when it is read in two #try blocks', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const server = await import(file('memoErrorServerTwo.brm.ts'));
      const { html } = await renderParts(server.default, {});
      expect(html.split('Error: The page could not render this part')).toHaveLength(3);
      expect(log).toHaveBeenCalledTimes(1);
      log.mockRestore();
    });

    it('sends the same error to the server HTML and to the resumed page', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await resume('catchLeak', { kind: 'error' });
      expect(text('.caught')).toBe('Error: The page could not render this part');
      log.mockRestore();
    });

    it('keeps the error as it is in development', async () => {
      const result = await page('cause', true);
      expect(result).toContain('SECRET-cause');
    });
  });

  describe('an error value in the page state', () => {
    const wrapped = (): Error =>
      Object.assign(new RangeError('m', { cause: new Error('SECRET-cause') }), {
        extra: 'SECRET-extra',
      });

    /** Resumes a page that holds the error, and reads what the browser holds of it. */
    async function held(error: Error): Promise<{ page: string; shown: unknown }> {
      // A page before this one in the same test stops first.
      stop?.();
      const server = await import(file('errorValue.brm.ts'));
      const { html, state } = await renderParts(server.default, { value: error });
      show(html + state);
      await startLoader();
      click(document.querySelector('.show')!);
      await waitFor(() => expect(text('.shown')).not.toBe(''));
      return { page: html + state, shown: JSON.parse(text('.shown')) };
    }

    it('keeps the class, name and message only', async () => {
      const { page, shown } = await held(wrapped());
      expect(shown).toEqual({
        isError: true,
        className: 'RangeError',
        name: 'RangeError',
        message: 'm',
        cause: false,
        own: ['message'],
      });
      expect(page).not.toContain('SECRET');
    });

    it('keeps the name of a subclass and sends an AggregateError as an Error named so', async () => {
      class Custom extends TypeError {
        override name = 'Custom';
      }
      const custom = await held(Object.assign(new Custom('c'), { token: 'SECRET-token' }));
      expect(custom.shown).toMatchObject({ className: 'TypeError', name: 'Custom', message: 'c' });
      expect(custom.page).not.toContain('SECRET');
      document.body.innerHTML = '';
      const aggregate = await held(new AggregateError([new Error('SECRET-inner')], 'agg'));
      expect(aggregate.shown).toMatchObject({ className: 'Error', name: 'AggregateError' });
      expect(aggregate.page).not.toContain('SECRET');
    });
  });

  describe('an error that streams to the browser', () => {
    const failure = (): Error =>
      Object.assign(new RangeError('m', { cause: new Error('SECRET-cause') }), {
        token: 'SECRET-token',
      });

    /** Renders the page, rejects the promise, and gives all the markup that the browser gets. */
    async function streamed(name: string, props: (wait: Promise<unknown>) => unknown) {
      const server = await import(file(`${name}.brm.ts`));
      let reject!: (error: unknown) => void;
      const wait = new Promise<string>((_, fail) => (reject = fail));
      wait.catch(() => {});
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => log.mockRestore());
      const page = await renderParts(server.default, props(wait), {});
      reject(failure());
      let all = page.html + page.state;
      for await (const chunk of page.pending) {
        all += chunk;
      }
      return all;
    }

    it('sends a #loading body that fails without its cause and fields', async () => {
      const all = await streamed('streamedFail', (wait) => ({ wait }));
      expect(all).not.toContain('SECRET');
    });

    it('sends the reason of a rejected promise in the state without its cause and fields', async () => {
      const all = await streamed('errorValue', (wait) => ({ value: { later: wait } }));
      expect(all).toContain('RangeError');
      expect(all).not.toContain('SECRET');
    });
  });

  describe('an error inside a streamed #loading body', () => {
    /** Shows a page with a memo that rejects after the page, and streams the rest. */
    async function streamed(name: string, dev: boolean): Promise<{ events: unknown[] }> {
      const server = await import(file(`${name}.brm.ts`));
      let reject!: (error: unknown) => void;
      const wait = new Promise<string>((_, fail) => (reject = fail));
      wait.catch(() => {});
      const page = await renderParts(server.default, { wait }, { dev });
      show(page.html + page.state);
      await startLoader();
      const events: unknown[] = [];
      window.addEventListener('brumate:error', (event) => {
        events.push((event as CustomEvent<{ error: unknown }>).detail.error);
      });
      expect(text('.fallback')).toBe('Loading');
      reject(new Error('The service is down'));
      for await (const chunk of page.pending) {
        appendChunk(chunk);
      }
      return { events };
    }

    const messages = [
      [true, 'Error: The service is down'],
      [false, 'Error: The page could not render this part'],
    ] as const;

    it.each(messages)('renders the #catch inside the body (dev %s)', async (dev, message) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await streamed('streamedCatchInside', dev);
      await waitFor(() => expect(text('.caught')).toBe(message));
      expect(document.querySelector('.fallback')).toBeNull();
      expect(document.querySelector('.data')).toBeNull();
      // Production logs the real error once, and the browser never sees it.
      expect(log).toHaveBeenCalledTimes(dev ? 0 : 1);
      expect(document.body.innerHTML.includes('The service is down')).toBe(dev);
      log.mockRestore();
    });

    it.each(messages)('renders the #catch around the boundary (dev %s)', async (dev, message) => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await streamed('streamedCatchAround', dev);
      await waitFor(() => expect(text('.caught')).toBe(message));
      expect(document.querySelector('.fallback')).toBeNull();
      expect(text('.before')).toBe('before');
      expect(document.body.innerHTML.includes('The service is down')).toBe(dev);
      log.mockRestore();
    });

    it.each(messages)(
      'renders the #catch of a parent #try around a child (dev %s)',
      async (dev, message) => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        await streamed('streamedCatchParent', dev);
        await waitFor(() => expect(text('.caught')).toBe(message));
        expect(document.querySelector('.fallback')).toBeNull();
        expect(text('.before')).toBe('before');
        expect(text('.after')).toBe('after');
        log.mockRestore();
      },
    );

    it.each(['streamedCatchInside', 'streamedCatchAround', 'streamedCatchParent'])(
      'renders the #catch in place for a reader without scripts: %s',
      async (name) => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        const server = await import(file(`${name}.brm.ts`));
        const wait = Promise.reject(new Error('The service is down'));
        wait.catch(() => {});
        const page = await renderParts(server.default, { wait }, { inOrder: true });
        expect(page.html).toMatch(
          /class="caught"[^>]*>Error: The page could not render this part</,
        );
        expect(page.html).not.toContain('class="fallback"');
        expect(page.html).toContain('<p class="before">before</p>');
        expect(page.html.includes('<!--l')).toBe(false);
        log.mockRestore();
      },
    );

    it('resumes a #catch body that has state, after the swap', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await streamed('streamedCatchState', true);
      await waitFor(() => expect(text('.caught')).toBe('Error: The service is down'));
      expect(document.querySelector('template[b-c]')).toBeNull();
      click(document.querySelector('.bump')!);
      await waitFor(() => expect(text('.n')).toBe('1'));
      log.mockRestore();
    });

    it('renders one #catch when two bodies of a #try fail', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await streamed('streamedCatchTwo', true);
      await waitFor(() => expect(text('.caught')).toBe('Error: The service is down'));
      expect(document.querySelectorAll('.caught')).toHaveLength(1);
      expect(document.querySelector('.fallback')).toBeNull();
      expect(document.querySelector('template[b-c]')).toBeNull();
      log.mockRestore();
    });

    it('renders the #catch of the inner #try when #try blocks are nested', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      await streamed('streamedCatchNested', true);
      await waitFor(() => expect(text('.inner')).toBe('Inner Error: The service is down'));
      expect(document.querySelector('.outer')).toBeNull();
      expect(document.querySelector('.fallback')).toBeNull();
      log.mockRestore();
    });

    it('reports the error to the page when no #try is around', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { events } = await streamed('streamedCatchNo', true);
      await waitFor(() => expect(events).toHaveLength(1));
      expect(String(events[0])).toBe('Error: The service is down');
      // The fallback stays, as there is nothing to show instead.
      expect(text('.fallback')).toBe('Loading');
      log.mockRestore();
    });
  });

  it('renders a #try body again with reset', async () => {
    await resume('retry', {}, {}, undefined, { dev: true });
    expect(text('.error')).toBe('Error: Not ready');

    // The body still fails, so the fallback renders again, and its button still works.
    click(document.querySelector('.retry')!);
    await waitFor(() => expect(loadedParts).toContain('Retry_pyus3c'));
    await waitFor(() => expect(text('.error')).toBe('Error: Not ready'));

    const shared = await import(file('retry.brm.client.shared.ts'));
    shared.heal();
    click(document.querySelector('.retry')!);
    await waitFor(() => expect(text('.ok')).toBe('Ready'));
    expect(document.querySelector('.error')).toBeNull();
  });

  it('shows the #catch again on reset when a memo that the server held still fails', async () => {
    await resume('heldReset', {});
    expect(document.querySelector('.caught')).not.toBeNull();
    click(document.querySelector('.reset')!);
    await new Promise((done) => setTimeout(done, 300));
    expect(document.querySelector('.caught')).not.toBeNull();
    expect(document.querySelector('.r0')).toBeNull();
  });

  it('renders the #catch body when a handler in the #try body throws, and resets', async () => {
    await resume('boom', {});
    expect(text('.count')).toBe('0');
    click(document.querySelector('.throw')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Clicked'));
    expect(document.querySelector('.count')).toBeNull();
    // The body renders again, with the current values.
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(text('.count')).toBe('0'));
    expect(document.querySelector('.caught')).toBeNull();
    // The error of the promise that an async handler returns counts too.
    click(document.querySelector('.async')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Later'));
  });

  it('catches the error of a memo that loads, and of an effect, in the #try around them', async () => {
    await resume('boom', {});
    click(document.querySelector('.count-up')!);
    await waitFor(() => expect(text('.loaded')).toBe('Loaded 0'));
    click(document.querySelector('.load')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Load 1 failed'));
    // Once the load works, the body renders again with the current values.
    const shared = await import(file('boom.brm.client.shared.ts'));
    shared.heal();
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(text('.loaded')).toBe('Loaded 1'));
    expect(text('.count')).toBe('1');
    click(document.querySelector('.count-up')!);
    click(document.querySelector('.count-up')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Effect at 3'));
  });

  it('catches the error of a binding that throws on an update, with no other browser code in the #try', async () => {
    await resume('tryBindingThrow', {});
    expect(text('.ok')).toBe('ok1');
    click(document.querySelector('.set')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: bad-2'));
    expect(document.querySelector('.ok')).toBeNull();
  });

  it('catches the rejection of an async effect in the #try around it', async () => {
    await resume('asyncEffectTry', {});
    click(document.querySelector('.up')!);
    await waitFor(() => expect(text('.ok')).toBe('1'));
    click(document.querySelector('.up')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Async effect at 2'));
  });

  it('catches the error of a memo in the #try around it, also when the write waited for the code', async () => {
    await resume('tryWaitingUpdate', {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    // The first click writes before the update code has loaded.
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Bad 1'));
    expect(errors).not.toHaveBeenCalled();
  });

  it('holds the memo error until a read: an effect in a #try throws, and never sees the old value', async () => {
    await resume('memoErrorEffect', {});
    clearRuns();
    click(document.querySelector('.warm')!);
    await waitFor(() => expect(text('.other')).toBe('1'));
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Bad 1'));
    expect(runsOf('both')).toEqual([]);
  });

  it('holds the memo error until a read: only the insert that reads it shows the #catch', async () => {
    await resume('memoErrorSplit', {});
    click(document.querySelector('.warm')!);
    await waitFor(() => expect(text('.other')).toBe('1'));
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Bad 1'));
    expect(text('.b')).toBe('1');
    expect(text('.c')).toBe('1');
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.b')).toBe('2'));
    expect(text('.caught')).toBe('Error: Bad 1');
  });

  it('holds the memo error until a read: the #try catches it also when the write waited for the code', async () => {
    await resume('tryWaitingUpdate', {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    // The first click writes before the update code has loaded.
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Bad 1'));
    expect(errors).not.toHaveBeenCalled();
  });

  it('holds the memo error until a read: a handler that writes goes on, and one that reads it throws', async () => {
    await resume('memoErrorHandler', {});
    click(document.querySelector('.warm')!);
    await waitFor(() => expect(text('.m')).toBe('1'));
    click(document.querySelector('.write')!);
    await waitFor(() => expect(text('.after')).toBe('yes'));
    expect(document.querySelector('.caught')).toBeNull();
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Bad 1'));
    expect(text('.seen')).toBe('none');
  });

  it('holds the memo error until a read: the memo holds its value again after a compute without a throw', async () => {
    await resume('memoErrorRecover', {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.seen')).toBe('none'));
    click(document.querySelector('.read')!);
    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    expect(String(errors.mock.calls[0]![0])).toBe('Error: Bad 1');
    expect(text('.seen')).toBe('none');
    click(document.querySelector('.bump')!);
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('ok2'));
  });

  it('holds the server error after resume: a handler that reads a failed memo throws to the #try', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    const server = await import(file('memoErrorResume.brm.ts'));
    const { html, state, pending } = await renderParts(server.default, {});
    // The page state holds no stack and no message of the error, and nothing is left to stream.
    expect(state).not.toContain('Server failed');
    expect(state).not.toContain('memoErrorResume');
    expect(state).not.toContain('stack');
    const chunks: string[] = [];
    for await (const chunk of pending) {
      chunks.push(chunk);
    }
    expect(chunks).toEqual([]);
    // The server logs the error, as for a server function that fails.
    expect(errors).toHaveBeenCalledTimes(1);
    show(html + state);
    await startLoader();
    click(document.querySelector('.warm')!);
    await waitFor(() => expect(text('.m')).toBe('1'));
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: The page could not compute a value'));
    expect(text('.seen')).toBe('none');
  }, 15000);

  it('holds the server error after resume: development sends the name and message, never a stack', async () => {
    const server = await import(file('memoErrorResume.brm.ts'));
    const { html, state } = await renderParts(server.default, {}, { dev: true });
    expect(state).toContain('Server failed');
    expect(state).not.toContain('at ');
    show(html + state);
    await startLoader();
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Server failed'));
  }, 15000);

  it('holds the server error after resume: a ServerError sends its message in production', async () => {
    const server = await import(file('memoErrorResumeShown.brm.ts'));
    const { html, state } = await renderParts(server.default, {});
    expect(state).toContain('Out of stock');
    show(html + state);
    await startLoader();
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Out of stock'));
  }, 15000);

  it('holds the memo error until a read: a rejected async memo throws at its read', async () => {
    await resume('memoErrorAsync', {});
    expect(text('.data')).toBe('ok0');
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Rejected 1'));
  });

  it('holds the memo error until a read: the server render shows the #catch when the memo is declared inside the #try', async () => {
    await resume('memoErrorServer', {}, {}, undefined, { dev: true });
    expect(text('.before')).toBe('before');
    expect(text('.caught')).toBe('Error: Bad 1');
    expect(document.querySelector('.data')).toBeNull();
    expect(text('.after')).toBe('after');
  });

  it('holds the memo error until a read: the server render shows the #catch when the memo is declared outside the #try', async () => {
    await resume('memoErrorServerOutside', {}, {}, undefined, { dev: true });
    expect(text('.caught')).toBe('Error: Bad 1');
  });

  it('holds the memo error until a read: a memo read in two #try blocks renders each #catch on the server', async () => {
    await resume('memoErrorServerTwo', {}, {}, undefined, { dev: true });
    expect(text('.first')).toBe('first Error: Bad');
    expect(text('.second')).toBe('second Error: Bad');
    expect(document.querySelector('.a')).toBeNull();
  });

  it('holds the memo error until a read: a script read throws on the server', async () => {
    const server = await import(file('memoErrorServerScript.brm.ts'));
    const { html } = await renderParts(server.default, {});
    expect(html).toContain('<p class="seen">caught Error: Bad 1</p>');
    expect(html).toContain('<p class="caught"');
    expect(html).not.toContain('class="data"');
  });

  it('pins the reads of a memo next to $isPending, and a read that two sites hold', async () => {
    const server = await import(file('memoErrorServerPending.brm.ts'));
    const { html } = await renderParts(server.default, {});
    expect(html).toContain('<p class="flag">n</p>');
    expect(html).toContain('<p class="value">2</p>');
  });

  it('holds the memo error until a read: an awaited memo declared outside the #try throws at its declaration on the server', async () => {
    await expect(resume('memoErrorAwaitOutside', {})).rejects.toThrow('Bar failed');
    expect(document.querySelector('.caught')).toBeNull();
  });

  it('holds the memo error until a read: a memo that reads a failed memo holds its error, not a stale one', async () => {
    await resume('memoErrorChain', {});
    click(document.querySelector('.warm')!);
    await waitFor(() => expect(text('.m')).toBe('1'));
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Bad 1'));
  });

  it('holds the memo error until a read: an insert shows the value again after a compute without a throw', async () => {
    await resume('memoErrorRecoverInsert', {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    expect(text('.shown')).toBe('ok0');
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.shown')).toBe('ok2'));
  });

  it('holds the memo error until a read: an awaited memo that rejects on the server renders the #catch and the rest', async () => {
    await resume('memoErrorAwaitServer', {}, {}, undefined, { dev: true });
    expect(text('.before')).toBe('before');
    expect(text('.caught')).toBe('Error: Bar failed');
    expect(text('.after')).toBe('after');
  });

  it('holds the memo error until a read: an awaited memo that recomputes into a rejection shows the #catch', async () => {
    await resume('memoErrorAwaitClient', {});
    expect(text('.data')).toBe('ok0');
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Rejected 1'));
  });

  it('stops updates that keep writing what they read, with one error, and the page goes on: a ref in a list that renders from the ref', async () => {
    await resume('refLoop', {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('.double')).toBe('2'));
    click(document.querySelector('.go')!);
    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    expect(String(errors.mock.calls[0]![0])).toContain('did not settle');
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('.double')).toBe('4'));
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it('stops an effect that writes what it reads, with an error in the nearest #try', async () => {
    await resume('depthLoop', {}, {}, undefined, { dev: true });
    click(document.querySelector('.start')!);
    // Without the guard, the effect runs until the cap of the fixture, 100000 runs.
    const caught = (): boolean => document.querySelector('.caught') !== null;
    await waitFor(() => expect(caught() || text('.count') === '100000').toBe(true));
    expect(caught(), `no #catch after ${text('.count')} runs`).toBe(true);
    expect(text('.caught')).toContain('$untrack');
    expect(text('.caught')).toContain('BRM187');
    expect(Number(text('.count'))).toBeLessThan(100000);
    // The rest of the page goes on.
    click(document.querySelector('.other')!);
    await waitFor(() => expect(text('.other-value')).toBe('1'));
  });

  it('stops an effect that calls the writer of its parent, with an event outside every #try', async () => {
    await resume('depthLoopProp', {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    const seen: string[] = [];
    function listen(event: Event): void {
      seen.push(String((event as CustomEvent<{ error: unknown }>).detail.error));
    }
    window.addEventListener('brumate:error', listen);
    onTestFinished(() => window.removeEventListener('brumate:error', listen));
    click(document.querySelector('.start')!);
    // Without the guard, the effect runs until the cap of the fixture, 100000 runs.
    await waitFor(() => expect(seen.length > 0 || text('.count') === '100000').toBe(true));
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatch(/The effect e\d+ of DepthLoopChild_\w+ did not settle/);
    expect(seen[0]).toContain('$untrack');
    // The message has the form of its catalog entry, so `brumate check` and the docs explain it.
    expect(findError(seen[0]!.replace(/^Error: /, ''))?.code).toBe('BRM187');
    expect(Number(text('.count'))).toBeLessThan(100000);
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it('reports an error outside every #try with an event, and to onError first', async () => {
    const server = await import(file('boom.brm.ts'));
    const { html, state } = await renderParts(server.default, {});
    show(html + state);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const seen: string[] = [];
    const reported: unknown[] = [];
    window.addEventListener('brumate:error', (event) =>
      seen.push(String((event as CustomEvent<{ error: unknown }>).detail.error)),
    );
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({
      load: (id) => import(modules.get(id)!),
      onError: (error, info) => reported.push(`${String(error)} in ${info.scope}`),
    });
    try {
      click(document.querySelector('.outside')!);
      await waitFor(() => expect(seen).toEqual(['Error: Outside']));
      expect(reported).toEqual(['Error: Outside in 0']);
      expect(errors).toHaveBeenCalledWith(new Error('Outside'));
      // An error that a `#try` catches is reported too, without the event.
      click(document.querySelector('.throw')!);
      await waitFor(() => expect(text('.caught')).toBe('Error: Clicked'));
      expect(reported).toHaveLength(2);
      expect(seen).toHaveLength(1);
    } finally {
      errors.mockRestore();
    }
  });

  it('reads the route and the navigation, on the server and after the browser changes them', async () => {
    const server = await import(file('where.brm.ts'));
    const request = new Request('http://localhost:3000/issues/7?q=bug');
    const { html, state } = await renderParts(
      server.default,
      {},
      { request, params: { id: '7' }, route: 'r' },
    );
    expect(html).toContain('<p class="where"');
    expect(state).toContain('b-params="{&quot;id&quot;:&quot;7&quot;}"');
    show(html + state);
    expect(text('.where')).toBe('/issues/7 bug 7');
    expect(text('.pending')).toBe('idle');
    await startLoader();
    // The browser changes them: the core reads the new route, and the navigation that loads.
    const client = await import('../src/runtime/client.ts');
    client.loader.init({ load: (id) => import(modules.get(id)!), listen: () => {} });
    client.setGlobal('brumate.navigation', {
      pending: true,
      from: 'http://localhost:3000/issues/7?q=bug',
      to: 'http://localhost:3000/issues/8',
    });
    await waitFor(() => expect(text('.pending')).toBe('to /issues/8'));
    history.pushState({}, '', '/issues/8?q=open');
    client.updateRoute();
    await waitFor(() => expect(text('.where')).toBe('/issues/8 open 7'));
    history.replaceState({}, '', '/');
    // This copy of the core was started by hand, so it stops by hand.
    client.loader.dispose();
  });

  it('loads a page from navigate(), and marks the page while it loads', async () => {
    document.body.innerHTML = '<p class="old">Old</p>';
    let finish: ((response: Response) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      () =>
        new Promise<Response>((answer) => {
          finish = answer;
        }),
    );
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    const { navigate } = await import('../src/runtime/routes.ts');
    const done = navigate('/next', { replace: true });
    await waitFor(() => expect(finish).toBeDefined());
    expect(document.documentElement.hasAttribute('data-navigating')).toBe(true);
    finish!(
      new Response(
        '<!doctype html><html><head><title>Next</title></head><body><h1>Next</h1></body></html>',
        {
          headers: { 'content-type': 'text/html' },
        },
      ),
    );
    await done;
    expect(text('h1')).toBe('Next');
    expect(location.pathname).toBe('/next');
    expect(document.documentElement.hasAttribute('data-navigating')).toBe(false);
    // A screen reader hears the title, and the focus starts at the heading.
    expect(text('[b-announcer]')).toBe('Next');
    expect(document.activeElement).toBe(document.querySelector('h1'));
    history.replaceState({}, '', '/');
  });

  it('calls server functions with errors and redirects', async () => {
    vi.resetModules();
    // The component and the test use the same copy of the runtime, so they share the request.
    const server = await import(file('session.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    // Calls go straight to the server function handler.
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
      runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init)),
    );
    const assign = vi.fn<(url: string) => void>();
    vi.stubGlobal('location', { ...window.location, assign });
    const request = new Request('http://localhost/', { headers: { 'x-user': 'Ada' } });
    const { html, state } = await runtime.render(server.default, {}, { request });
    show(html + state);
    vi.resetModules();
    // Without client navigation, a redirect loads the page in full.
    const { startWithoutNavigation } = await import('../src/runtime/static-loader.ts');
    stop = startWithoutNavigation({ load: (id) => import(modules.get(id)!) });
    expect(text('.user')).toBe('Ada');

    click(document.querySelector('.ok')!);
    await waitFor(() => expect(text('.message')).toBe('Hello Ada'));

    click(document.querySelector('.empty')!);
    await waitFor(() => expect(text('.message')).toBe('A name is required'));

    click(document.querySelector('.admin')!);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/admin'));
  });

  it('sends the build with calls, and loads the next page in full after a deploy', async () => {
    vi.resetModules();
    const server = await import(file('session.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    const builds: (string | null)[] = [];
    // The server is of a newer build, and the function of the call is gone from it.
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const request = new Request(`http://localhost${url}`, init);
      builds.push(request.headers.get('x-brumate-build'));
      return runtime.handleRequest({}, request, '/_brumate', { build: 'new' });
    });
    const assign = vi.fn<(url: string) => void>();
    const { href, origin } = window.location;
    vi.stubGlobal('location', { href, origin, assign });
    const request = new Request('http://localhost/', { headers: { 'x-user': 'Ada' } });
    const { html, state } = await runtime.render(server.default, {}, { request, build: 'old' });
    show(`${html}${state}<a class="next" href="/next">Next</a>`);
    expect(state).toContain('b-build="old"');
    const skews: string[] = [];
    document.addEventListener('brumate:skew', (event) =>
      skews.push((event as CustomEvent<string>).detail),
    );
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!), build: 'old' });

    click(document.querySelector('.ok')!);
    await waitFor(() => expect(text('.message')).toBe('The site changed. Load the page again'));
    expect(builds).toEqual(['old']);
    expect(skews).toEqual(['call']);
    // The next link is a full page load, with the code of the new build.
    click(document.querySelector('.next')!);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('http://localhost:3000/next'));
  });

  it('reports the error of code that fails to load when the build is the same', async () => {
    sessionStorage.clear();
    const { reload, skews, reported } = await failingHandlers('b1');
    click(document.querySelector('.throw')!);
    await waitFor(() => expect(reported).toContain('Error: Top level'));
    expect(reload).not.toHaveBeenCalled();
    expect(skews).toEqual([]);
  });

  it('loads the page again once for each build when the code of the page is gone', async () => {
    sessionStorage.clear();
    const { reload, skews, reported, restart } = await failingHandlers('b2');
    click(document.querySelector('.throw')!);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(skews).toEqual(['code']);
    // The page loads again, from a cache that still serves the page of the old build. Its code
    // is gone too, and the page does not load again for the same build.
    await restart();
    click(document.querySelector('.throw')!);
    await waitFor(() => expect(reported).toContain('Error: Top level'));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('loads the page again when the bundle that the server names is gone', async () => {
    sessionStorage.clear();
    const { reload, skews, reported, restart } = await failingHandlers('b2', true);
    click(document.querySelector('.throw')!);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(skews).toEqual(['code']);
    // The same build again does not load the page again.
    await restart();
    click(document.querySelector('.throw')!);
    await waitFor(() => expect(reported.length).toBeGreaterThan(0));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('reports a bundle that is gone when the build is the same', async () => {
    sessionStorage.clear();
    const { reload, skews, reported } = await failingHandlers('b1', true);
    click(document.querySelector('.throw')!);
    await waitFor(() => expect(reported).toContainEqual(expect.stringContaining('gone-bundle')));
    expect(reload).not.toHaveBeenCalled();
    expect(skews).toEqual([]);
  });

  it('loads async memos again when their inputs change', async () => {
    vi.resetModules();
    const server = await import(file('search.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
      runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init)),
    );
    const { html, state } = await runtime.render(server.default, {});
    show(html + state);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    expect(items()).toEqual(['apple', 'apricot', 'banana']);

    const field = document.querySelector('input')!;
    field.value = 'ap';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    // The old results stay while the new ones load.
    await waitFor(() => expect(document.querySelector('.pending')).not.toBeNull());
    expect(items()).toEqual(['apple', 'apricot', 'banana']);

    // "b" answers before "ap", and the answer for "ap" is dropped.
    field.value = 'b';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => expect(items()).toEqual(['banana']));
    await waitFor(() => expect(document.querySelector('.pending')).toBeNull());
    await new Promise((done) => setTimeout(done, 120));
    expect(items()).toEqual(['banana']);
  });

  it('streams server function answers, sends files, and aborts calls that are out of date', async () => {
    vi.resetModules();
    const server = await import(file('stream.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
      runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init)),
    );
    const aborted: string[] = [];
    (globalThis as { aborted?: string[] }).aborted = aborted;
    const { html, state } = await runtime.render(
      server.default,
      {},
      { request: new Request('http://localhost/') },
    );
    show(html + state);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    // The server renders the first value of a stream.
    expect(text('.value')).toBe('1');

    // The memo takes each value as it arrives.
    click(document.querySelector('.more')!);
    const seen = new Set<string>();
    await waitFor(() => {
      seen.add(text('.value'));
      expect(text('.value')).toBe('4');
    });
    expect(seen.size).toBeGreaterThan(1);

    // Files and blobs go as parts of form data, in arrays and objects too.
    click(document.querySelector('.upload')!);
    await waitFor(() => expect(text('.uploaded')).toBe('note.txt: hello, blob: world'));

    // A newer input aborts the call of the older one.
    const field = document.querySelector('input')!;
    aborted.length = 0;
    field.value = 'b';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise((done) => setTimeout(done, 5));
    field.value = 'c';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => expect(text('.echoed')).toBe('c'));
    // The call for "b" is aborted: on the server, or before it gets there when the test runs slowly.
    await waitFor(() => expect(aborted).toContain('c:false'));
    expect(aborted).not.toContain('b:false');
    delete (globalThis as { aborted?: string[] }).aborted;
  });

  it('runs reactive logic from a module as values of the component', async () => {
    await resume('uses-counter', {});
    expect(text('.a')).toBe('1 2');
    expect(text('.b')).toBe('10');
    click(document.querySelector('.a')!);
    await waitFor(() => expect(text('.a')).toBe('2 4'));
    // Each call has its own values.
    expect(text('.b')).toBe('10');
    click(document.querySelector('.b')!);
    await waitFor(() => expect(text('.b')).toBe('11'));
    // The second call reads `base` through its parameter, so a reset takes its current value.
    click(document.querySelector('.base')!);
    await waitFor(() => expect(text('.base')).toBe('11'));
    click(document.querySelector('.b')!);
    await waitFor(() => expect(text('.b')).toBe('12'));
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(text('.b')).toBe('11'));
  });

  it('updates markup that a #template renders, from an update in the browser', async () => {
    await resume('template-update', {});
    expect(text('.price')).toBe('Subtotal: 1');
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.price')).toBe('Subtotal: 2'));
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.price')).toBe('Subtotal: 3'));
    expect(document.querySelectorAll('.price')).toHaveLength(1);
  });

  it('updates both inserts of a memo of a #template call after resume', async () => {
    await resume('memoTemplateTwice', {});
    expect(text('.a')).toBe('1');
    expect(text('.b')).toBe('1');
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.b')).toBe('2'));
    expect(text('.a')).toBe('2');
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.b')).toBe('3'));
    expect(text('.a')).toBe('3');
  });

  it('updates three inserts of a memo of a #template call after resume', async () => {
    await resume('memoTemplateThrice', {});
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.c')).toBe('2'));
    expect(text('.a')).toBe('2');
    expect(text('.b')).toBe('2');
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.c')).toBe('3'));
    expect(text('.a')).toBe('3');
    expect(text('.b')).toBe('3');
  });

  it('gives each insert of a memo of a #template call its own scope on the server', async () => {
    await resume('memoTemplateTwice', {});
    const [a, b] = document.querySelectorAll('.v');
    expect(a!.getAttribute('b-b')).not.toBe(b!.getAttribute('b-b'));
  });

  it('updates both inserts of a signal of a #template call after resume', async () => {
    await resume('signalTemplateTwice', {});
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.b')).toBe('2'));
    expect(text('.a')).toBe('2');
  });

  it('updates three inserts of a signal of a #template call after resume', async () => {
    await resume('signalTemplateThrice', {});
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.c')).toBe('2'));
    expect(text('.a')).toBe('2');
    expect(text('.b')).toBe('2');
  });

  it('updates both inserts of a prop of a #template call after resume', async () => {
    await resume('propTemplateTwice', {});
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.b')).toBe('2'));
    expect(text('.a')).toBe('2');
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.b')).toBe('3'));
    expect(text('.a')).toBe('3');
  });

  it('updates three inserts of a prop of a #template call after resume', async () => {
    await resume('propTemplateThrice', {});
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.c')).toBe('2'));
    expect(text('.a')).toBe('2');
    expect(text('.b')).toBe('2');
  });

  it('shows a const of a #template call at each insert', async () => {
    await resume('constTemplateThrice', {});
    expect(text('.a')).toBe('1');
    expect(text('.b')).toBe('1');
    expect(text('.c')).toBe('1');
  });

  it('inserts a #template call that the page state holds in a block that opens', async () => {
    await resume('signalTemplateLater', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('.b')).toBe('1'));
    expect(text('.a')).toBe('1');
    click(document.querySelector('.add')!);
    await waitFor(() => expect(text('.b')).toBe('2'));
    expect(text('.a')).toBe('2');
  });

  it('inserts a prop of a #template call with no slots in a block that opens', async () => {
    await resume('propTemplateStatic', {});
    expect(text('.a')).toBe('5');
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('.b')).toBe('5'));
  });

  it('inserts a context value of a #template call in a block that opens', async () => {
    await resume('contextTemplateStatic', {});
    expect(text('.a')).toBe('4');
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('.b')).toBe('4'));
  });

  it('updates both inserts of a memo of a #template call with a destructured default', async () => {
    await resume('memoTemplateDestructured', {});
    const [a, b] = document.querySelectorAll('.v');
    expect(a!.getAttribute('b-b')).not.toBe(b!.getAttribute('b-b'));
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('.b')).toBe('2'));
    expect(text('.a')).toBe('2');
  });

  it('sends a memo of the call of a #template that a prop passes', async () => {
    await resume('passedTemplateMemo', {});
    expect(text('.a')).toBe('1');
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('.b')).toBe('1'));
    click(document.querySelector('.add')!);
    await waitFor(() => expect(text('.b')).toBe('2'));
    expect(text('.a')).toBe('2');
  });

  it('renders a component in a #template call that the page state sends', async () => {
    await resume('signalTemplateComponent', {});
    expect(text('.a')).toBe('item');
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('.b')).toBe('item'));
  });

  it('renders a component in a same-file #template that updates in the browser', async () => {
    await resume('tplImportHost', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelectorAll('.row')).toHaveLength(6));
    expect(text('.row')).toBe('a *a');
    click(document.querySelector('.pick')!);
    await waitFor(() => expect(text('.row')).toBe('aa'));
    expect(document.querySelectorAll('.row')[1]!.textContent).toBe('b *b');
    expect(document.querySelectorAll('.item')).toHaveLength(6);
  });

  it('keeps the component of a #template when the template updates in place, with no cleanup', async () => {
    const log: string[] = [];
    (globalThis as { tplImportLog?: string[] }).tplImportLog = log;
    onTestFinished(() => {
      delete (globalThis as { tplImportLog?: string[] }).tplImportLog;
    });
    await resume('tplImportHost', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelectorAll('.row')).toHaveLength(6));
    // A click on each item runs its effect: an effect never runs before a change (website/docs/effects.md).
    for (const item of document.querySelectorAll('.item')) {
      click(item);
    }
    await waitFor(() => expect(log.filter((entry) => entry.startsWith('mount'))).toHaveLength(6));
    log.length = 0;
    const items = [...document.querySelectorAll('.item')];
    click(document.querySelector('.pick')!);
    await waitFor(() => expect(text('.row')).toBe('aa'));
    // A pick calls the template again for every row, which updates in place: no row is replaced.
    expect(log).toEqual([]);
    expect([...document.querySelectorAll('.item')]).toEqual(items);
  });

  it('keeps the scopes flat when a browser-rendered list calls a template of its file again', async () => {
    await resume('scopeLeak', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelectorAll('.row')).toHaveLength(3));
    const client = await import('../src/runtime/client.ts');
    const counts = [client.scopes.size];
    for (let pick = 1; pick <= 4; pick++) {
      click(document.querySelector('.pick')!);
      await waitFor(() =>
        expect(document.querySelectorAll('.row')[pick % 3]!.textContent).toBe(
          ['Cat', 'Dog', 'Bird'][pick % 3] + ' *',
        ),
      );
      counts.push(client.scopes.size);
    }
    expect(new Set(counts).size).toBe(1);
  });

  it('updates a template of the file in place, so an input keeps focus and its value', async () => {
    await resume('tplInPlace', {});
    const input = document.querySelector<HTMLInputElement>('.row .field')!;
    input.focus();
    input.value = 'typed';
    const client = await import('../src/runtime/client.ts');
    const counts: number[] = [];
    for (let pick = 1; pick <= 4; pick++) {
      click(document.querySelector('.pick')!);
      await waitFor(() =>
        expect(document.querySelectorAll('.row')[pick % 3]!.textContent).toContain('*'),
      );
      click(document.querySelector('.tick')!);
      await waitFor(() => expect(document.querySelector('.row .n')!.textContent).toBe(`${pick}`));
      // The row keeps its input: the node, the focus and what was typed.
      expect(document.querySelector('.row .field')).toBe(input);
      expect(document.activeElement).toBe(input);
      expect(input.value).toBe('typed');
      counts.push(client.scopes.size);
    }
    expect(new Set(counts).size).toBe(1);
  });

  it('updates a template of the file in place in a browser-rendered keyed list', async () => {
    await resume('tplInPlaceHost', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelectorAll('ul .row')).toHaveLength(3));
    const client = await import('../src/runtime/client.ts');
    const rows = () => [...document.querySelectorAll<HTMLElement>('ul .row')];
    const inputs = rows().map((row) => row.querySelector('input')!);
    inputs[0]!.focus();
    inputs[0]!.value = 'typed';
    const count = client.scopes.size;
    click(document.querySelector('.tick')!);
    await waitFor(() => expect(rows()[0]!.textContent).toBe('a1'));
    expect(rows().map((row) => row.querySelector('input'))).toEqual(inputs);
    expect(document.activeElement).toBe(inputs[0]);
    expect(inputs[0]!.value).toBe('typed');
    // A keyed move keeps each row with its input, and the arguments of the next update.
    click(document.querySelector('.reverse')!);
    await waitFor(() => expect(rows().map((row) => row.textContent)).toEqual(['c1', 'b1', 'a1']));
    click(document.querySelector('.tick')!);
    await waitFor(() => expect(rows().map((row) => row.textContent)).toEqual(['c2', 'b2', 'a2']));
    expect(rows()[2]!.querySelector('input')).toBe(inputs[0]);
    expect(inputs[0]!.value).toBe('typed');
    // The list of calls renders each one, and again at an update.
    expect(document.querySelector('.pair')!.textContent).toBe('p2q2');
    expect(client.scopes.size).toBe(count);
  });

  it('renders a template whose top element is an `<a>` in the SVG that it is inserted in', async () => {
    await resume('tplSvgLink', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.host .lnk')).not.toBeNull());
    expect(document.querySelector('.host .lnk')!.namespaceURI).toBe('http://www.w3.org/2000/svg');
  });

  it('keeps the namespace of a mix of an ambiguous template and a clone in SVG', async () => {
    await resume('tplSvgMixed', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.host .dot')).not.toBeNull());
    const svg = 'http://www.w3.org/2000/svg';
    expect(document.querySelector('.host .lnk')!.namespaceURI).toBe(svg);
    expect(document.querySelector('.host .dot')!.namespaceURI).toBe(svg);
  });

  it('keeps the namespace of the text and the nodes of a list in an ambiguous template', async () => {
    await resume('tplSvgWrap', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.host .dot')).not.toBeNull());
    const svg = 'http://www.w3.org/2000/svg';
    expect(document.querySelector('.host .wrap')!.namespaceURI).toBe(svg);
    expect(document.querySelector('.host .lbl')!.namespaceURI).toBe(svg);
    expect(document.querySelector('.host .dot')!.namespaceURI).toBe(svg);
  });

  it('places a template that a parameter holds inside an ambiguous template', async () => {
    await resume('tplChildrenParam', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.host .lnk .inner')).not.toBeNull());
    expect(document.querySelector('.host')!.textContent).toBe('go');
    expect(document.body.textContent).not.toContain('[object');
  });

  it('places a component in an ambiguous template whose text says function', async () => {
    await resume('tplFunctionText', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.host .boxed .card')).not.toBeNull());
    expect(document.body.innerHTML).not.toContain('<!--f');
  });

  it('keeps the text and the comments of a component that look like a mark', async () => {
    await resume('tplMarkText', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.host .lnk')).not.toBeNull());
    expect(document.querySelector('.host .lnk')!.textContent).toBe('go/*$$n0:QQ*/go');
  });

  it('places a template inside the HTML of an ambiguous template', async () => {
    await resume('tplAmbiguousInner', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.host .lnk .inner')).not.toBeNull());
    expect(document.querySelector('.host')!.textContent).toBe('go');
    expect(document.body.textContent).not.toContain('[object');
  });

  it('places a component inside the HTML of an ambiguous template', async () => {
    await resume('tplAmbiguousBox', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.host .boxed .card')).not.toBeNull());
    expect(document.body.innerHTML).not.toContain('<!--f');
  });

  it('writes a title and a textarea that start with a value', async () => {
    await resume('tplLeadingValue', {});
    expect(document.querySelector('.area')!.textContent).toBe('tail end');
    expect(document.querySelector('.z')).not.toBeNull();
  });

  it('replaces a template of the file with another template at the same insert', async () => {
    await resume('tplInPlaceHost', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.one .row')).not.toBeNull());
    const client = await import('../src/runtime/client.ts');
    const count = client.scopes.size;
    click(document.querySelector('.swap')!);
    await waitFor(() => expect(document.querySelector('.one .tag')).not.toBeNull());
    expect(document.querySelector('.one .row')).toBeNull();
    click(document.querySelector('.swap')!);
    await waitFor(() => expect(document.querySelector('.one .row')).not.toBeNull());
    expect(document.querySelector('.one .tag')).toBeNull();
    click(document.querySelector('.tick')!);
    await waitFor(() => expect(text('.one .n')).toBe('1'));
    expect(client.scopes.size).toBe(count);
  });

  it('updates each call of one template in its own scope, also one that shows later', async () => {
    await resume('tplInPlaceMulti', {});
    const field = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
    const first = field('.a .in');
    const [name, email] = document.querySelectorAll<HTMLInputElement>('.form .in');
    first.value = 'one';
    name!.focus();
    name!.value = 'two';
    email!.value = 'three';
    // A call that the server did not render takes none of the scopes of the others.
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.b')).toBe('B0'));
    expect(text('.a')).toBe('A0');
    click(document.querySelector('.tick')!);
    await waitFor(() => expect(text('.b')).toBe('B1'));
    expect(text('.a')).toBe('A1');
    expect(text('.form')).toBe('Name!1Email1');
    // Calls at one scope, with a default value, keep their inputs.
    expect(field('.a .in')).toBe(first);
    expect(document.querySelectorAll('.form .in')[0]).toBe(name);
    expect(document.querySelectorAll('.form .in')[1]).toBe(email);
    expect(document.activeElement).toBe(name);
    expect([first.value, name!.value, email!.value]).toEqual(['one', 'two', 'three']);
    // A parameter that nothing reads, with an arrow in its type, does not stop it.
    expect(text('.unread')).toBe('1');
  });

  it('updates in place a template prop that only renders a component, which a child calls', async () => {
    await resume('tplPropCellPage', {});
    const inputs = [...document.querySelectorAll<HTMLInputElement>('.cell-row .in')];
    expect(inputs).toHaveLength(2);
    inputs[1]!.focus();
    inputs[1]!.value = 'typed';
    click(document.querySelector('.cell-tick')!);
    await waitFor(() => expect(text('.cell-row.b')).toBe('1'));
    expect(text('.cell-row.a')).toBe('1');
    // The template's scope has no anchor of its own, yet its component keeps its nodes.
    expect([...document.querySelectorAll('.cell-row .in')]).toEqual(inputs);
    expect(document.activeElement).toBe(inputs[1]);
    expect(inputs[1]!.value).toBe('typed');
  });

  it('keeps the input of a template with a parameter that nothing reads', async () => {
    await resume('tplInPlaceMulti', {});
    const input = document.querySelector<HTMLInputElement>('.unread .in')!;
    input.value = 'kept';
    click(document.querySelector('.tick')!);
    await waitFor(() => expect(text('.unread')).toBe('1'));
    expect(document.querySelector('.unread .in')).toBe(input);
    expect(input.value).toBe('kept');
  });

  it('runs the cleanups of a template that another template replaces, and keeps the scopes flat', async () => {
    const log: string[] = [];
    (globalThis as { tplImportLog?: string[] }).tplImportLog = log;
    onTestFinished(() => {
      delete (globalThis as { tplImportLog?: string[] }).tplImportLog;
    });
    await resume('tplReplace', {});
    const client = await import('../src/runtime/client.ts');
    const swap = async (to: string) => {
      click(document.querySelector('.swap')!);
      await waitFor(() => expect(document.querySelector(`.slot .${to}`)).not.toBeNull());
    };
    // A click starts the effect, as an effect never runs before a change.
    click(document.querySelector('.item')!);
    await waitFor(() => expect(log).toContain('mount x 2'));
    log.length = 0;
    await swap('two');
    expect(log).toEqual(['cleanup x']);
    // The rounds after it make the same scopes.
    const counts: number[] = [];
    for (let round = 0; round < 3; round++) {
      await swap('one');
      await swap('two');
      counts.push(client.scopes.size);
    }
    expect(new Set(counts).size).toBe(1);
  });

  it('calls functions that a context provides', async () => {
    await resume('provide-functions', {});
    expect(text('.count')).toBe('0');
    click(document.querySelector('.one')!);
    await waitFor(() => expect(text('.count')).toBe('1'));
    click(document.querySelector('.ten')!);
    await waitFor(() => expect(text('.count')).toBe('11'));
    click(document.querySelector('.double')!);
    await waitFor(() => expect(text('.count')).toBe('22'));
    // Functions in a list of the value.
    click(document.querySelector('.hundred')!);
    await waitFor(() => expect(text('.count')).toBe('122'));
    click(document.querySelector('.less')!);
    await waitFor(() => expect(text('.count')).toBe('121'));
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(text('.count')).toBe('0'));
  });

  it('loads a memo that returns a promise without saying so', async () => {
    await resume('doubler', {});
    expect(text('p')).toBe('2');
    click(document.querySelector('button')!);
    await waitFor(() => expect(document.querySelector('.pending')).not.toBeNull());
    expect(text('p')).toBe('2');
    await waitFor(() => expect(text('p')).toBe('4'));
    expect(document.querySelector('.pending')).toBeNull();
  });

  it('provides contexts to components, and updates them', async () => {
    await resume('themes', {});
    expect(text('.a .themed')).toBe('dark');

    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(text('.a .themed')).toBe('light'));

    // A component that the client renders reads the current value.
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.b .themed')).toBe('light'));

    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(text('.b .themed')).toBe('dark'));
    expect(text('.a .themed')).toBe('dark');
  });

  it('creates unique IDs with $id', async () => {
    await resume('fields', {});
    // The items of the #for are in its block, 0, and their dots are `_` in the IDs.
    expect(inputIds()).toEqual(['b0-0', 'b0_0-0', 'b0_1-0']);
    expect(document.querySelector('label')!.htmlFor).toBe('b0-0');
    expect(document.querySelector('input')!.getAttribute('aria-describedby')).toBe('b0-1');

    click(document.querySelector('button')!);
    await waitFor(() => expect(inputIds()).toHaveLength(4));
    // The client makes IDs from its own scope IDs, so they differ from the server's.
    expect(new Set(inputIds()).size).toBe(4);
    const added = document.querySelectorAll('input')[3]!;
    expect(document.querySelectorAll('label')[3]!.htmlFor).toBe(added.id);
  });

  it('updates the title and #head blocks', async () => {
    vi.resetModules();
    const server = await import(file('page.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    const { html, state, head } = await runtime.render(server.default, {});
    document.head.innerHTML = head;
    show(html + state);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    expect(document.title).toBe('Count 0 <');

    click(document.querySelector('.add')!);
    await waitFor(() => expect(document.title).toBe('Count 1 <'));
    expect(document.head.querySelector('meta')!.getAttribute('content')).toBe('Clicked 1 times');

    click(document.querySelector('.open')!);
    await waitFor(() =>
      expect(document.head.querySelector('link[rel="canonical"]')).not.toBeNull(),
    );
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.head.querySelector('link')).toBeNull());
    document.head.innerHTML = '';
  });

  it('sets the title from the last <title> of #head, also one that a block renders', async () => {
    vi.resetModules();
    const server = await import(file('markupTitle.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    const { html, state, head } = await runtime.render(server.default, {});
    // The one title is the title of the head, with no copy of the server. A <title> of an <svg> stays.
    expect(head).toMatch(
      /^<!--P[\d.]+--><title b-b="[\d.:]+" b-t>0 left \| Todos<\/title><!--\/P-->$/,
    );
    expect(html).toContain('<svg><title>Icon</title></svg>');
    document.head.innerHTML = head;
    show(html + state);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    expect(document.title).toBe('0 left | Todos');

    click(document.querySelector('.add')!);
    await waitFor(() => expect(document.title).toBe('1 left | Todos'));
    // The last one in the page wins, so the title of the #if body does.
    click(document.querySelector('.edit')!);
    await waitFor(() => expect(document.title).toBe('Unsaved changes & more | Todos'));
    click(document.querySelector('.add')!);
    await waitFor(() => expect(text('title[b-t]')).toBe('2 left | Todos'));
    expect(document.title).toBe('Unsaved changes & more | Todos');
    click(document.querySelector('.edit')!);
    await waitFor(() => expect(document.title).toBe('2 left | Todos'));
    // The title of the markup keeps its text.
    expect(text('title[b-t]')).toBe('2 left | Todos');
    expect(text('svg title')).toBe('Icon');
    document.head.innerHTML = '';
  });

  it('puts the last title first in the head, when several render', async () => {
    const server = await import(file('twoTitles.brm.ts'));
    const { head } = await renderParts(server.default, {});
    expect(head.startsWith('<title>Page | Site</title>')).toBe(true);
    expect(head.match(/<title b-t>/g)).toHaveLength(2);
  });

  it('reports a <title> outside #head, and keeps those of <head> and <svg>', () => {
    const compileMarkup = (markup: string) => compile(markup, { filename: 'Title.brm' });
    expect(() => compileMarkup('<title>Home</title>')).toThrow('Put <title> in #head');
    expect(() => compileMarkup('#if (true) { <title>Home</title> }')).toThrow(
      'Put <title> in #head',
    );
    const document = compileMarkup(
      '<html><head><title>Site</title></head><body><svg><title>Icon</title></svg></body></html>',
    );
    expect(document.server).not.toContain('$$ctx.title');
  });

  it('shares functions between parts', async () => {
    await resume('shared', {});
    click(document.querySelector('.one')!);
    await waitFor(() => expect(text('p')).toBe('Count: 2'));
    click(document.querySelector('.two')!);
    await waitFor(() => expect(text('p')).toBe('Count: 6'));
  });

  it('updates #loading bodies that the server rendered before a change', async () => {
    vi.resetModules();
    // A fresh copy of the module, because another test released its data.
    const fresh = await import(`${file('loading.brm.ts')}?stale`);
    const { html, state, pending } = await renderParts(fresh.default, {});
    show(html + state);
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });

    // The value changes before the body arrives.
    click(document.querySelector('.outer')!);
    await waitFor(() => expect(text('.outer')).toBe('1'));

    fresh.release('Ada');
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    expect(text('.greeting')).toBe('Hello Ada');
    // The server rendered 0, but the body shows the current value.
    await waitFor(() => expect(text('.inner')).toBe('1'));
  });

  it('finds the markers of streamed #loading bodies without reading the whole page', async () => {
    vi.resetModules();
    const fresh = await import(`${file('loading.brm.ts')}?markers`);
    const { html, state, pending } = await renderParts(fresh.default, {});
    show(html + state);
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    const walkers = vi.spyOn(document, 'createTreeWalker');
    const pageWalks = (): number =>
      walkers.mock.calls.filter(([root]) => root === document.documentElement).length;

    // The core reads the page once when it starts. The update to the body that is not there yet does not.
    click(document.querySelector('.outer')!);
    await waitFor(() => expect(text('.outer')).toBe('1'));
    expect(pageWalks()).toBe(1);

    fresh.release('Ada');
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    await waitFor(() => expect(text('.inner')).toBe('1'));
    click(document.querySelector('.inner')!);
    await waitFor(() => expect(text('.inner')).toBe('2'));
    expect(text('.outer')).toBe('2');
    expect(pageWalks()).toBe(1);
    walkers.mockRestore();
  });

  it('updates a counter', async () => {
    await resume('counter', {});
    expect(text('p')).toBe('0 / 0');
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('p')).toBe('1 / 2'));
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('p')).toBe('2 / 4'));
  });

  it('adds and toggles todos', async () => {
    const calls: [string, unknown][] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push([url, JSON.parse(init.body as string)]);
      return new Response(toChunkStream(undefined));
    });
    await resume('todos', {
      initial: [
        { id: '1', title: 'Write the docs', done: true, at: new Date('2026-10-01T00:00:00Z') },
        { id: '2', title: 'Build the compiler', done: false, at: new Date('2026-10-20T00:00:00Z') },
      ],
    });
    expect(text('p')).toBe('1 left');
    // Items that stay in place are not moved when the list changes.
    const removed: Node[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        removed.push(...record.removedNodes);
      }
    });
    observer.observe(document.querySelector('ul')!, { childList: true });

    const field = document.querySelector('input')!;
    field.value = 'Ship it';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    const submit = new Event('submit', { bubbles: true, cancelable: true });
    document.querySelector('form')!.dispatchEvent(submit);
    expect(submit.defaultPrevented).toBe(true);

    await waitFor(() => expect(document.querySelectorAll('li')).toHaveLength(3));
    expect(text('li:last-child')).toContain('Ship it');
    expect(text('p')).toBe('2 left');
    observer.disconnect();
    expect(removed).toEqual([]);
    expect(field.value).toBe('');
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]![0]).toBe('/_brumate/Todos_t3g9lr%23persist');

    click(document.querySelector('li')!);
    await waitFor(() => expect(text('p')).toBe('3 left'));
    expect(document.querySelector('li')!.getAttribute('class')).toBeNull();

    // The new item resumes like the others.
    click(document.querySelector('li:last-child')!);
    await waitFor(() => expect(text('p')).toBe('2 left'));
    expect(document.querySelector('li:last-child')!.getAttribute('class')).toBe('done');
  });

  it('runs handlers in the order of their events', async () => {
    vi.stubGlobal('fetch', async () => new Response(toChunkStream(undefined)));
    // The events come while the code of the page loads.
    await resume('todos', { initial: [] }, { all: 100 });
    const field = document.querySelector('input')!;
    field.value = 'First';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    document
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => expect(document.querySelectorAll('li')).toHaveLength(1));
    expect(text('li')).toContain('First');
  });

  it('updates a child through a function prop', async () => {
    await resume('parent', {});
    const [first, second] = document.querySelectorAll('button');
    expect(first!.textContent).toBe('1');
    click(first!);
    await waitFor(() => expect(first!.textContent).toBe('2'));
    click(first!);
    await waitFor(() => expect(first!.textContent).toBe('3'));
    expect(second!.textContent).toBe('5');
  });

  it('renders components in blocks that change', async () => {
    await resume('list', {});
    expect(buttons().map((button) => button.textContent)).toEqual(['1', '2']);

    click(buttons()[0]!);
    await waitFor(() => expect(buttons()[0]!.textContent).toBe('2'));

    click(document.querySelector('.add')!);
    await waitFor(() => expect(buttons()).toHaveLength(3));
    expect(buttons()[2]!.textContent).toBe('3');
    expect(text('li:last-child span')).toBe('Item 3');

    // The child that the client rendered resumes like the others.
    click(buttons()[2]!);
    await waitFor(() => expect(buttons()[2]!.textContent).toBe('4'));

    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelector('section button')?.textContent).toBe('3'));
    expect(text('section .slot')).toBe('Item');
  });

  it('adds several items at once, around the items that stay', async () => {
    await resume('batch', {});
    const list = document.querySelector('ul')!;
    const removed: Node[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        removed.push(...record.removedNodes);
      }
    });
    observer.observe(list, { childList: true });
    // Each insert puts a fragment into the list: of the template that a new item cloned.
    const insert = vi.spyOn(list, 'insertBefore');

    click(document.querySelector('.fill')!);
    await waitFor(() => expect(document.querySelectorAll('li')).toHaveLength(6));
    observer.disconnect();
    const inserts = insert.mock.calls.filter(([node]) => node instanceof DocumentFragment);
    insert.mockRestore();
    expect([...list.querySelectorAll('span')].map((span) => span.textContent)).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
      'f',
    ]);
    expect(buttons().map((button) => button.textContent)).toEqual(['1', '2', '3', '4', '5', '6']);
    // The items that stay are not moved. Each new item goes in with its own insert, so its nodes
    // move once, and nothing else is inserted.
    expect(removed).toEqual([]);
    expect(inserts).toHaveLength(4);

    // The new items resume like the others.
    click(buttons()[4]!);
    await waitFor(() => expect(buttons()[4]!.textContent).toBe('6'));
    click(buttons()[0]!);
    await waitFor(() => expect(buttons()[0]!.textContent).toBe('2'));
    click(buttons()[1]!);
    await waitFor(() => expect(buttons()[1]!.textContent).toBe('3'));
    expect(buttons().map((button) => button.textContent)).toEqual(['2', '3', '3', '4', '6', '6']);
  });

  it('switches branches, lists and client blocks', async () => {
    await resume('blocks', { items: ['one', 'two'], tab: 'b' });
    expect(text('body > p')).toBe('B');

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    await waitFor(() => expect(document.querySelector('body > p')!.textContent).toBe('A'));

    expect(document.querySelectorAll('ul li')).toHaveLength(2);
    click(document.querySelector('section')!);
    await waitFor(() => expect(text('ul')).toBe('Empty'));

    await waitFor(() => expect(document.body.textContent).toContain('Client only'));
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('input')));
  });

  it('renders a client block in place of its fallback', async () => {
    await resume('clientElse', {});
    expect(text('.fallback')).toBe('Loading 0');
    expect(document.querySelector('.body')).toBeNull();
    await waitFor(() => expect(text('.body')).toBe('Client 0'));
    expect(document.querySelector('.fallback')).toBeNull();
    click(document.querySelector('.outer')!);
    await waitFor(() => expect(text('.body')).toBe('Client 1'));
    expect(text('.outer')).toBe('1');
  });

  it('stops the window listeners of markup that is gone, such as a page that navigation left', async () => {
    await resume('blocks', { items: ['one', 'two'], tab: 'b' });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    await waitFor(() => expect(text('body > p')).toBe('A'));
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b' }));
    await waitFor(() => expect(text('body > p')).toBe('B'));
    document.querySelector('template[b-listen]')!.remove();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' }));
    await new Promise((done) => setTimeout(done, 50));
    expect(text('body > p')).toBe('B');
  });
});

/** Collects what a render sends after the page. */
async function allPending(pending: AsyncIterable<string>): Promise<string> {
  let result = '';
  for await (const chunk of pending) {
    result += chunk;
  }
  return result;
}

/**
 * Answers the requests of the browser with the route of a fixture, and runs the scripts
 * that are added to the page, in order, as a browser does. jsdom does not run them.
 */
async function withRoute(
  name: string,
  test: (fetch: Mock<(url: string, init: RequestInit) => Promise<Response>>) => Promise<void>,
): Promise<void> {
  const server = await import(file(`${name}.brm.ts`));
  const tree = { page: async () => server };
  const fetch = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(
    async (url, init) =>
      (await handleRoute(tree, new Request(new URL(url, 'http://localhost/'), init)))!,
  );
  vi.stubGlobal('fetch', fetch);
  const scripts = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (node.nodeName === 'SCRIPT') {
          run(node as Element);
        }
      }
    }
  });
  scripts.observe(document.body, { childList: true });
  try {
    await test(fetch);
  } finally {
    scripts.disconnect();
  }
}

describe('gather', () => {
  it('renders the list empty on the server, and fills it as the stream sends values', async () => {
    const server = await import(file('gatherList.brm.ts'));
    const page = await renderParts(server.default, {});
    expect(page.html).toContain('<li class="empty">Nothing yet</li>');
    await resume('gatherList', {});
    click(document.querySelector('.ask')!);
    // The items arrive one by one, and the list shows the first before the stream ends.
    const seen = new Set<number>();
    const counter = new MutationObserver(() =>
      seen.add(document.querySelectorAll('li:not(.empty)').length),
    );
    counter.observe(document.querySelector('ol')!, { childList: true, subtree: true });
    await waitFor(() =>
      expect([...document.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
        'word 1',
        'word 2',
        'word 3',
      ]),
    );
    counter.disconnect();
    expect([...seen]).toEqual([1, 2, 3]);
  });
});

describe('fallbacks kept in development', () => {
  it('keeps the fallback and the body of each swap, by boundary', async () => {
    const server = await import(file('revealOrder.brm.ts'));
    const done: Record<string, () => void> = {};
    const wait = Object.fromEntries(
      ['first', 'second', 'third'].map((name) => [
        name,
        new Promise<void>((resolve) => (done[name] = resolve)),
      ]),
    );
    const page = await renderParts(server.default, { wait }, { dev: true });
    show(page.html + page.state);
    const chunks = page.pending[Symbol.asyncIterator]();
    done.first!();
    appendChunk((await chunks.next()).value as string);
    const kept = (globalThis as { $bD?: Record<string, { f: Node[]; b: Node[] }> }).$bD!['0']!;
    expect(kept.f.map((node) => (node as Element).outerHTML)).toEqual([
      '<p class="wait-first">Loading first</p>',
    ]);
    expect((kept.b[0] as Element).textContent).toBe('first');
    delete (globalThis as { $bD?: unknown }).$bD;
  });
});

describe('the trace of a render', () => {
  it('ends the page with what the server did, in development', async () => {
    const server = await import(file('awaitedStream.brm.ts'));
    const tree = { page: async () => server };
    const answer = (await handleRoute(tree, new Request('http://localhost/'), { dev: true }))!;
    const reading = answer.text();
    server.release(['a', 'b']);
    const html = await reading;
    const script = /<script type="application\/json" b-trace>(.*?)<\/script>$/.exec(html);
    expect(script).not.toBeNull();
    const trace = JSON.parse(script![1]!) as {
      entries: { kind: string; label: string; end?: number }[];
    };
    expect(trace.entries.map((entry) => [entry.kind, entry.label])).toEqual(
      expect.arrayContaining([
        ['render', '/'],
        ['memo', 'tags'],
        ['body', '#loading 0'],
        ['stream', 'the rest of the page'],
      ]),
    );
    expect(trace.entries.every((entry) => entry.end !== undefined)).toBe(true);
    // Without dev, the page has no trace.
    server.release(['a']);
    const plain = await (await handleRoute(tree, new Request('http://localhost/')))!.text();
    expect(plain).not.toContain('b-trace');
  });
});

describe('#reveal', () => {
  /** Promises that the test settles, by name. */
  function waits(): { wait: Record<string, Promise<void>>; go: (name: string) => void } {
    const done: Record<string, () => void> = {};
    const wait: Record<string, Promise<void>> = {};
    for (const name of ['first', 'second', 'third']) {
      wait[name] = new Promise<void>((resolve) => (done[name] = resolve));
    }
    return { wait, go: (name) => done[name]!() };
  }

  it('sends the bodies in the order of the markup, and shows one fallback at a time', async () => {
    const server = await import(file('revealOrder.brm.ts'));
    const { wait, go } = waits();
    const page = await renderParts(server.default, { wait });
    // Only the fallback of the first body shows. The others wait in templates.
    expect(page.html).toContain('<p class="wait-first">Loading first</p>');
    expect(page.html).toMatch(/<template b-f="1"><p class="wait-second">/);
    expect(page.html).toMatch(/<template b-f="2"><p class="wait-third">/);
    const chunks: string[] = [];
    const reading = (async () => {
      for await (const chunk of page.pending) {
        chunks.push(chunk);
      }
    })();
    // The data arrives backwards, and the bodies still show from the first.
    go('third');
    go('second');
    await new Promise((done) => setTimeout(done, 20));
    expect(chunks.join('')).not.toContain('b-l=');
    go('first');
    await reading;
    const order = [...chunks.join('').matchAll(/<template b-l="(\d+)">/g)].map((match) => match[1]);
    expect(order).toEqual(['0', '1', '2']);
    // The body that shows brings the fallback of the next one in.
    const first = chunks.join('').split('<template b-l="1">')[0]!;
    expect(first).toContain('function $bF(i)');
    expect(first).toContain('$bS(0,function(){$bF(1)})');
  });

  /** The bodies of a page in the order that its stream sends them, as the data arrives in `arrive`. */
  async function streamOrder(name: string, arrive: string[]): Promise<string[]> {
    const server = await import(file(`${name}.brm.ts`));
    const { wait, go } = waits();
    const page = await renderParts(server.default, { wait });
    const sent: string[] = [];
    const reading = (async () => {
      for await (const chunk of page.pending) {
        sent.push(...[...chunk.matchAll(/<template b-l="(\d+)">/g)].map((match) => match[1]!));
      }
    })();
    for (const name of arrive) {
      go(name);
      // oxlint-disable-next-line no-await-in-loop -- Each arrives on its own.
      await new Promise((done) => setTimeout(done, 5));
    }
    await reading;
    return sent;
  }

  it('sends the bodies from the last with backwards, and at once with together', async () => {
    expect(await streamOrder('revealBackwards', ['first', 'second', 'third'])).toEqual([
      '2',
      '1',
      '0',
    ]);
    expect(await streamOrder('revealTogether', ['second', 'first', 'third'])).toEqual([
      '0',
      '1',
      '2',
    ]);
    expect(await streamOrder('revealOrder', ['second', 'third', 'first'])).toEqual(['0', '1', '2']);
  });

  it('orders the #loading blocks of the components that it renders', async () => {
    expect(await streamOrder('revealParts', ['third', 'second', 'first'])).toEqual(['0', '1', '2']);
    const server = await import(file('revealParts.brm.ts'));
    const page = await renderParts(server.default, waits());
    // Only the fallback of the first component shows.
    expect(page.html).toContain('<p class="wait-first">Loading first</p>');
    expect(page.html).toMatch(/<template b-f="1"><p class="wait-second">/);
  });

  it('lets a body that fails take its turn, so the bodies after it still show', async () => {
    const server = await import(file('revealOrder.brm.ts'));
    const { wait, go } = waits();
    const failing = Promise.reject(new Error('the profile service is down'));
    failing.catch(() => {});
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const page = await renderParts(server.default, { wait: { ...wait, first: failing } });
    go('second');
    go('third');
    const sent = await allPending(page.pending);
    expect([...sent.matchAll(/<template b-l="(\d+)">/g)].map((match) => match[1])).toEqual([
      '1',
      '2',
    ]);
    // The fallback of the second body still comes out of its template.
    expect(sent.indexOf('$bF(1)')).toBeLessThan(sent.indexOf('<template b-l="1">'));
    error.mockRestore();
  });

  it('swaps the bodies and the fallbacks in the browser', async () => {
    const server = await import(file('revealOrder.brm.ts'));
    const { wait, go } = waits();
    const page = await renderParts(server.default, { wait });
    show(page.html + page.state);
    const chunks = page.pending[Symbol.asyncIterator]();
    go('first');
    appendChunk((await chunks.next()).value as string);
    expect(text('.first')).toBe('first');
    // The second fallback came out of its template, and the third still waits.
    expect(text('.wait-second')).toBe('Loading second');
    expect(document.querySelector('.wait-third')).toBeNull();
  });
});

describe('#defer', () => {
  it('renders the fallback in the page, and the body in a request of its own', async () => {
    const server = await import(file('deferred.brm.ts'));
    const page = await renderParts(server.default, {});
    // The #for before the block takes ID 0, so the block's boundary is 1.
    expect(page.html).toContain('<template b-b="0:1" b-defer="idle:1:0"></template><!--l1-->');
    expect(page.html).toContain('<p class="fallback">Loading</p><!--/l-->');
    expect(page.html).not.toContain('greeting');

    const request = new Request('http://localhost/', { headers: { 'x-user': 'Ada' } });
    const parts = await renderParts(
      server.default,
      {},
      { request, defer: { boundary: 1, at: '0:1' } },
    );
    expect(parts.defer).toBe('found');
    expect(parts.html).toBe('');
    const body = await allPending(parts.pending);
    expect(body).toContain('<template b-l="1"><p class="greeting">Hello Ada</p>');
    expect(body).toContain('$bS(1)');
    // The body's scopes are inside the boundary, and its records have references of their own.
    expect(body).toMatch(/<script b-state b-scopes b-next="\d+" b-root="d1">/);
    expect(body).toContain('1.0');

    const elsewhere = await renderParts(
      server.default,
      {},
      {
        defer: { boundary: 1, at: '0:2' },
      },
    );
    expect(elsewhere.defer).toBe('moved');
    const missing = await renderParts(server.default, {}, { defer: { boundary: 4, at: '0:1' } });
    expect(missing.defer).toBe('missing');
  });

  it('renders no component after the block in the request for its body', async () => {
    const server = await import(file('deferredLater.brm.ts'));
    const { seen } = await import(file('seen.ts'));
    seen.length = 0;
    await renderParts(server.default, {});
    expect(seen).toEqual(['before', 'after']);
    seen.length = 0;
    const parts = await renderParts(server.default, {}, { defer: { boundary: 0, at: '0:0' } });
    expect(parts.defer).toBe('found');
    expect(await allPending(parts.pending)).toContain('<i>body</i>');
    expect(seen).toEqual(['before', 'body']);
  });

  it('answers the request for a body from the route, and 409 when the block moved', async () => {
    const server = await import(file('deferred.brm.ts'));
    const tree = { page: async () => server };
    const ask = (at: string): Promise<Response | undefined> =>
      handleRoute(
        tree,
        new Request('http://localhost/', { headers: { 'x-brumate-defer': `1 ${at}` } }),
      );
    const found = (await ask('0:1'))!;
    expect(found.status).toBe(200);
    expect(found.headers.get('x-brumate-defer')).toBe('1');
    expect(found.headers.get('vary')).toContain('x-brumate-defer');
    expect(await found.text()).toContain('Hello guest');
    expect((await ask('0:7'))!.status).toBe(409);
    const page = (await handleRoute(tree, new Request('http://localhost/')))!;
    expect(page.headers.get('vary')).toContain('x-brumate-defer');
  });

  it('renders a block of a component inside a #loading body of its parent', async () => {
    const server = await import(file('deferredParent.brm.ts'));
    const request = new Request('http://localhost/');
    const page = await renderParts(server.default, {}, { request });
    const chunks = await allPending(page.pending);
    // The block is inside boundary 0, after the #for of its component, so its boundary is 0.1.
    expect(chunks).toContain('<template b-b="0.0:1" b-defer="idle:0.1:0">');
    const parts = await renderParts(
      server.default,
      {},
      { request, defer: { boundary: '0.1', at: '0.0:1' } },
    );
    expect(parts.defer).toBe('found');
    const body = await allPending(parts.pending);
    expect(body).toContain('<template b-l="0.1"><p class="greeting">Hello guest</p>');
    // Only the target body is sent, not the #loading body around it.
    expect(body).not.toContain('b-l="0"');
  });

  it('sends a prerendered page, then the bodies of its blocks in the same response', async () => {
    const server = await import(file('deferred.brm.ts'));
    const tree = { page: async () => server };
    const page = await renderParts(server.default, {});
    const shell = page.html + page.state;
    const request = new Request('http://localhost/', { headers: { 'x-user': 'Ada' } });
    const answer = (await handleRoute(tree, request, { shell }))!;
    expect(answer.headers.get('cache-control')).toBe('private, no-cache');
    const html = await answer.text();
    // The shell comes first, with the block marked, then the body of the block for this user.
    expect(html.startsWith(shell.replace('b-defer="idle:1:0"', 'b-defer="idle:1:0" b-hole'))).toBe(
      true,
    );
    expect(html).toContain('<template b-l="1"><p class="greeting">Hello Ada</p>');
    // A request for a body, and client navigation, render the route as usual.
    const body = (await handleRoute(
      tree,
      new Request('http://localhost/', { headers: { 'x-brumate-defer': '1 0:1' } }),
      { shell },
    ))!;
    expect(body.headers.get('x-brumate-defer')).toBe('1');
  });

  it('sends the style of a block in the request for its body', async () => {
    const server = await import(file('deferredStyled.brm.ts'));
    const page = await renderParts(server.default, {});
    const anchor = /b-b="([^"]+)" b-defer="idle:([^:"]+):/.exec(page.html)!;
    const parts = await renderParts(
      server.default,
      {},
      { defer: { boundary: Number(anchor[2]), at: anchor[1]! } },
    );
    expect(parts.defer).toBe('found');
    // A client navigation can remove the CSS of the route while only the fallback shows, so the
    // body brings the rules of its block.
    expect(await allPending(parts.pending)).toMatch(
      /<template b-l="\d+"><style[^>]*>[^<]*\.greeting/,
    );
  });

  it('sends the style of a block that an #if or a #for holds, in the request for its body', async () => {
    for (const name of ['deferredStyledIf', 'deferredStyledFor']) {
      // oxlint-disable-next-line no-await-in-loop -- One page at a time keeps the message clear.
      const server = await import(file(`${name}.brm.ts`));
      // oxlint-disable-next-line no-await-in-loop -- One page at a time keeps the message clear.
      const page = await renderParts(server.default, {});
      const anchors = [...page.html.matchAll(/b-b="([^"]+)" b-defer="idle:([^:"]+):/g)];
      expect(anchors.length).toBeGreaterThan(0);
      for (const [, at, boundary] of anchors) {
        // oxlint-disable-next-line no-await-in-loop -- One block at a time keeps the message clear.
        const parts = await renderParts(
          server.default,
          {},
          { defer: { boundary: boundary!, at: at! } },
        );
        expect(parts.defer).toBe('found');
        // oxlint-disable-next-line no-await-in-loop -- One block at a time keeps the message clear.
        const body = await allPending(parts.pending);
        expect(body, `${name} ${at}`).toMatch(/<template b-l="[^"]+"><style[^>]*>[^<]*\.greeting/);
      }
    }
  });

  it('waits for the stylesheets of a body that the response brings before it swaps in', async () => {
    const server = await import(file('deferred.brm.ts'));
    const tree = { page: async () => server };
    const page = await renderParts(server.default, {});
    const answer = (await handleRoute(tree, new Request('http://localhost/'), {
      shell: page.html + page.state,
    }))!;
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>());
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    // The body links a stylesheet that the page does not have.
    const html = (await answer.text()).replace(
      '<template b-l="1">',
      '<template b-l="1"><link rel="stylesheet" href="/slow.css">',
    );
    const [shell, ...bodies] = html.split(/(?=<template b-l=)/);
    show(shell!);
    await startLoader();
    for (const body of bodies) {
      appendChunk(body);
    }
    // The fallback stays until the sheet loads.
    const preload = document.head.querySelector('link[rel=preload][href="/slow.css"]')!;
    expect(preload).not.toBeNull();
    expect(document.querySelector('.greeting')).toBeNull();
    expect(document.querySelector('.fallback')).not.toBeNull();
    preload.dispatchEvent(new Event('load'));
    await waitFor(() => expect(document.querySelector('.greeting')).not.toBeNull());
    expect(document.querySelector('.fallback')).toBeNull();
    expect(document.head.querySelector('link[rel=preload]')).toBeNull();
  });

  it('swaps in the bodies that the response brings, without asking for them', async () => {
    const server = await import(file('deferred.brm.ts'));
    const tree = { page: async () => server };
    const page = await renderParts(server.default, {});
    const answer = (await handleRoute(tree, new Request('http://localhost/'), {
      shell: page.html + page.state,
    }))!;
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal('fetch', fetch);
    const [shell, ...bodies] = (await answer.text()).split(/(?=<template b-l=)/);
    // The loader starts before the body arrives, as on a slow response, and leaves the block alone.
    show(shell!);
    await startLoader();
    await new Promise((done) => setTimeout(done, 20));
    for (const body of bodies) {
      appendChunk(body);
    }
    await waitFor(() => expect(text('.greeting')).toBe('Hello guest'));
    expect(document.querySelector('.fallback')).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('puts the body in place of the fallback when its trigger fires', async () => {
    await withRoute('deferred', async (fetch) => {
      await resume('deferred', {});
      expect(text('.fallback')).toBe('Loading');
      await waitFor(() => expect(text('.greeting')).toBe('Hello guest'));
      expect(document.querySelector('.fallback')).toBeNull();
      const headers = new Headers(fetch.mock.calls[0]![1].headers);
      expect(headers.get('x-brumate-defer')).toBe('1 0:1');
      expect(headers.get('x-brumate-base')).toBe('0');
      // The body reads the signal of its component, which the page has.
      click(document.querySelector('.inner')!);
      await waitFor(() => expect(text('.inner')).toBe('2'));
      expect(text('.count')).toBe('2');
    });
  });

  it('loads a block of a component that a #loading body of its parent renders', async () => {
    await withRoute('deferredParent', async (fetch) => {
      const server = await import(file('deferredParent.brm.ts'));
      const { html, state, pending } = await renderParts(
        server.default,
        {},
        {
          request: new Request('http://localhost/'),
        },
      );
      document.body.innerHTML = html;
      document.body.insertAdjacentHTML('beforeend', state);
      for await (const chunk of pending) {
        document.body.insertAdjacentHTML('beforeend', chunk);
      }
      await startLoader();
      await waitFor(() => expect(text('.greeting')).toBe('Hello guest'));
      expect(document.querySelector('.fallback')).toBeNull();
      expect(new Headers(fetch.mock.calls[0]![1].headers).get('x-brumate-defer')).toBe('0.1 0.0:1');
      click(document.querySelector('.inner')!);
      await waitFor(() => expect(text('.inner')).toBe('2'));
      expect(text('.count')).toBe('2');
    });
  });

  it('renders the body for the request when the browser wrote another value of the page', async () => {
    await withRoute('deferredWritten', async () => {
      const server = await import(file('deferredWritten.brm.ts'));
      const tree = { page: async () => server };
      // The page was prerendered for no user, and the request for the body is for Ada.
      vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        // The body arrives after the browser wrote a value of the page.
        await waitFor(() => expect(text('.loaded')).toBe('loaded'));
        return (await handleRoute(tree, new Request(new URL(url, 'http://localhost/'), init)))!;
      });
      const prerendered = await renderParts(server.default, { user: 'guest' });
      show(prerendered.html + prerendered.state);
      await startLoader();
      await waitFor(() => expect(text('.loaded')).toBe('loaded'));
      await waitFor(() => expect(text('.greeting')).toBe('Hello Ada'));
      // The write of the browser does not run the body again over the state of the page.
      await new Promise((done) => setTimeout(done, 50));
      expect(text('.greeting')).toBe('Hello Ada');
    });
  });

  it('keeps the fallback of a block that the browser renders, and asks for nothing', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await withRoute('deferredClient', async (fetch) => {
      await resume('deferredClient', {});
      await waitFor(() =>
        expect(warn).toHaveBeenCalledWith(
          expect.stringContaining('renders a #defer block in the browser'),
        ),
      );
      await waitFor(() => expect(text('.fallback')).toBe('Loading'));
      await new Promise((done) => setTimeout(done, 50));
      expect(document.querySelector('.greeting')).toBeNull();
      expect(fetch).not.toHaveBeenCalled();
    });
    warn.mockRestore();
  });

  it('loads a block inside the body of another block, after it', async () => {
    await withRoute('deferredNested', async (fetch) => {
      await resume('deferredNested', {});
      await waitFor(() => expect(text('.inner')).toBe('Inner'));
      expect(text('.outer')).toBe('Outer');
      expect(document.querySelector('.outer-wait')).toBeNull();
      expect(document.querySelector('.inner-wait')).toBeNull();
      expect(
        fetch.mock.calls.map(([, init]) => new Headers(init.headers).get('x-brumate-defer')),
      ).toEqual(['0 0:0', '0.0 0.0:0']);
    });
  });
});

describe('refs', () => {
  it('writes a ref of an outer scope after its element is in the page', async () => {
    await resume('refs', {});
    expect(text('body')).not.toContain('ready');
    click(document.querySelectorAll('button')[1]!);
    await waitFor(() => expect(text('section')).toBe('ready'));
  });
});

describe('children', () => {
  it('renders children again on the client', async () => {
    await resume('cards', {});
    expect(document.querySelector('.inner')).toBeNull();
    click(document.querySelectorAll('.open')[0]!);
    await waitFor(() => expect(text('.inner')).toBe('Hello'));
    // Closing and opening again renders them once more.
    click(document.querySelectorAll('.open')[0]!);
    await waitFor(() => expect(document.querySelector('.inner')).toBeNull());
    click(document.querySelectorAll('.open')[0]!);
    await waitFor(() => expect(text('.inner')).toBe('Hello'));
  });

  it('inserts markup through the Trusted Types policy of the page, when the browser has one', async () => {
    const html: string[] = [];
    const policies: string[] = [];
    vi.stubGlobal('trustedTypes', {
      createPolicy(name: string, rules: { createHTML(value: string): string }) {
        policies.push(name);
        return { createHTML: (value: string) => (html.push(value), rules.createHTML(value)) };
      },
    });
    await resume('cards', {});
    click(document.querySelectorAll('.open')[0]!);
    await waitFor(() => expect(text('.inner')).toBe('Hello'));
    expect(policies).toEqual(['brumate']);
    expect(html.some((value) => value.includes('Hello'))).toBe(true);
  });

  it('keeps the handlers and updates of children that the client renders', async () => {
    await resume('cards', {});
    click(document.querySelectorAll('.open')[1]!);
    await waitFor(() => expect(text('.inc')).toBe('0'));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('.inc')).toBe('1'));
  });

  it('a dynamic tag keeps the handlers of a spread when the browser renders it', async () => {
    await resume('dynamicKeys', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.list')).not.toBeNull());
    press('a');
    await waitFor(() => expect(text('.presses')).toBe('1'));
  });

  it('keeps the handlers of a spread on dynamic tags of a list that the browser renders', async () => {
    await resume('dynamicKeysEach', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelectorAll('.row').length).toBe(2));
    for (const row of document.querySelectorAll('.row')) {
      row.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    }
    await waitFor(() => expect(text('.presses')).toBe('2'));
  });

  it('writes the b-on of a dynamic tag escaped, with its own handlers first', async () => {
    await resume('dynamicKeysArgs', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.list')).not.toBeNull());
    const on = document.querySelector('.list')!.getAttribute('b-on')!;
    expect(on).toBe(
      'click=DynamicKeysArgs_nhpusu#h9@-1 keydown:prevent(Enter,")=DynamicKeysArgs_nhpusu#h12@0@%5B%22say%20%5C%22hi%5C%22%20%26%20%3Cb%3E%22%5D',
    );
    click(document.querySelector('.list')!);
    await waitFor(() => expect(text('.seen')).toBe('own'));
    expect(press('Enter').defaultPrevented).toBe(true);
    await waitFor(() => expect(text('.seen')).toBe('say "hi" & <b>'));
    expect(press('x').defaultPrevented).toBe(false);
    expect(press('"').defaultPrevented).toBe(true);
  });

  it('a dynamic tag that changes its element keeps the handlers of a spread', async () => {
    await resume('dynamicKeysSwap', {});
    expect(press('Enter').defaultPrevented).toBe(true);
    await waitFor(() => expect(text('.presses')).toBe('1'));
    click(document.querySelector('.swap')!);
    await waitFor(() => expect(document.querySelector('section.list')).not.toBeNull());
    expect(document.querySelector('div.list')).toBeNull();
    // The new element writes its own entries and those of the spread, escaped.
    const on = document.querySelector('section.list')!.getAttribute('b-on')!;
    expect(on).toBe(
      'click=DynamicKeysSwap_5gjjdw#h8@-1 keydown:prevent(Enter,")=DynamicKeysSwap_5gjjdw#h12@0@%5B%22say%20%5C%22hi%5C%22%20%26%20%3Cb%3E%22%5D',
    );
    click(document.querySelector('.list')!);
    await waitFor(() => expect(text('.seen')).toBe('own'));
    expect(press('"').defaultPrevented).toBe(true);
    await waitFor(() => expect(text('.seen')).toBe('say "hi" & <b>'));
    expect(text('.presses')).toBe('2');
    expect(press('x').defaultPrevented).toBe(false);
  });

  it('a component in a dynamic tag keeps the handlers of its caller', async () => {
    await resume('componentTagHandlers', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.wrap')).not.toBeNull());
    const on = document.querySelector('.wrap')!.getAttribute('b-on')!;
    expect(on).toMatch(/click=ScopeWrap\S*#h\d+ click=AsButton\S*#h\d+@\S+/);
    click(document.querySelector('.wrap')!);
    await waitFor(() => expect(text('.inner')).toBe('1'));
    await waitFor(() => expect(text('.own')).toBe('1'));
  });

  it('a dynamic tag keeps its own handlers when its spread updates', async () => {
    await resume('dynamicKeysLive', {});
    click(document.querySelector('.next')!);
    await waitFor(() =>
      expect(document.querySelector('.list')!.getAttribute('data-extra')).toBe('two'),
    );
    click(document.querySelector('.list')!);
    await waitFor(() => expect(text('.seen')).toBe('own'));
    press('a');
    await waitFor(() => expect(text('.presses')).toBe('1'));
  });

  it('updates children that the server rendered before values changed', async () => {
    await resume('cards', {});
    click(document.querySelector('.outside')!);
    click(document.querySelector('.outside')!);
    await waitFor(() => expect(document.querySelector('.outside')).not.toBeNull());
    click(document.querySelectorAll('.open')[2]!);
    await waitFor(() => expect(text('.seen')).toBe('2'));
  });

  it('skips updates to children in a closed block without reading the whole page', async () => {
    await resume('cards', {});
    const walkers = vi.spyOn(document, 'createTreeWalker');
    const pageWalks = (): number =>
      walkers.mock.calls.filter(([root]) => root === document.documentElement).length;
    click(document.querySelector('.outside')!);
    await waitFor(() => expect(pageWalks()).toBe(1));
    // The core read the page once when it started. Each update to `.seen` misses, and does not read it again.
    click(document.querySelector('.outside')!);
    click(document.querySelector('.outside')!);
    click(document.querySelectorAll('.open')[2]!);
    await waitFor(() => expect(text('.seen')).toBe('3'));
    expect(pageWalks()).toBe(1);
    walkers.mockRestore();
  });
});

describe('head in #loading', () => {
  it('moves the head of a #loading body into the head, and sets the title', async () => {
    const server = await import(file('lateHead.brm.ts'));
    const { html, state, head, pending } = await renderParts(server.default, {});
    expect(head).toBe('<title>Loading</title>');
    document.head.innerHTML = head;
    show(html + state);
    server.release('Ada');
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    expect(document.title).toBe('Profile of Ada');
    expect(document.head.querySelector('meta[name="author"]')?.getAttribute('content')).toBe('Ada');
    expect(text('.profile')).toBe('Ada');
    expect(document.querySelector('template')).toBeNull();
  });
});

describe('stylesheets of a #loading body', () => {
  /** Streams the `lateHead` page with a stylesheet in its body, and returns the preload of it. */
  async function streamWithSheet(): Promise<Element> {
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>());
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const server = await import(file('lateHead.brm.ts'));
    const { html, state, head, pending } = await renderParts(server.default, {});
    document.head.innerHTML = head;
    show(html + state);
    server.release('Ada');
    for await (const chunk of pending) {
      appendChunk(
        chunk.replace(
          '<template b-l="0">',
          '<template b-l="0"><link rel="stylesheet" href="/late.css">',
        ),
      );
    }
    return document.head.querySelector('link[rel=preload][href="/late.css"]')!;
  }

  it('applies the head of the body after the body, when the swap waits for a sheet', async () => {
    const preload = await streamWithSheet();
    expect(preload).not.toBeNull();
    // The title and the head wait for the body.
    expect(document.title).not.toBe('Profile of Ada');
    expect(document.head.querySelector('meta[name="author"]')).toBeNull();
    preload.dispatchEvent(new Event('load'));
    await waitFor(() => expect(text('.profile')).toBe('Ada'));
    expect(document.title).toBe('Profile of Ada');
    expect(document.head.querySelector('meta[name="author"]')?.getAttribute('content')).toBe('Ada');
  });

  it('keeps swapping when a swap that waited throws', async () => {
    const preload = await streamWithSheet();
    const scope = globalThis as unknown as { $bX: (id: unknown) => void };
    const swap = scope.$bX;
    scope.$bX = () => {
      scope.$bX = swap;
      throw new Error('swap failed');
    };
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => {
      error.mockRestore();
    });
    preload.dispatchEvent(new Event('load'));
    await waitFor(() => expect((globalThis as { $bN?: number }).$bN).toBe(0));
    // The next body swaps in at once, and the records that waited are released.
    document.body.innerHTML =
      '<!--l9--><p class="old">old</p><!--/l--><template b-l="9"><p class="new">new</p></template>';
    // oxlint-disable-next-line no-eval -- The swap code comes from the server render.
    (0, eval)('$bS(9)');
    expect(text('.new')).toBe('new');
    expect(error).toHaveBeenCalledWith(expect.objectContaining({ message: 'swap failed' }));
    expect((globalThis as { $bQ?: unknown }).$bQ).toBe(0);
  });
});

describe('contexts of templates that a component renders', () => {
  it('reads the contexts of the component that renders the template', async () => {
    await resume('tplContextListPage', {});
    // The server renders the first item in place too.
    expect(text('.reader.zero')).toBe('7');
    click(document.querySelector('.ctx-add')!);
    await waitFor(() => expect(text('.reader.one')).toBe('7'));
  });
});

describe('spreads that update together', () => {
  it('keeps the attributes of a rest prop when another spread of the element changes', async () => {
    await resume('spreadRestPage', {});
    click(document.querySelector('.spread-bump')!);
    await waitFor(() =>
      expect(document.querySelector('[data-count]')!.getAttribute('data-count')).toBe('1'),
    );
    const element = document.querySelector('[data-count]')!;
    expect(element.className).toBe('spread-rest');
    expect(element.getAttribute('title')).toBe('Kept');
  });
});

describe('a spread onto a component', () => {
  // spreadChildrenWrap spreads its rest onto spreadChildrenBox, so every prop of the box can
  // change in the project, its children too.
  it('keeps the children of the component when another prop changes', async () => {
    await resume('spreadChildrenPage', {});
    const input = document.querySelector<HTMLInputElement>('.sc-direct')!;
    input.focus();
    click(document.querySelector('.sc-tone')!);
    await waitFor(() => expect(input.parentElement!.className).toBe('sc-b'));
    expect(document.querySelector('.sc-direct')).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it('keeps the children of the component in a template when the template updates', async () => {
    await resume('spreadChildrenPage', {});
    const input = document.querySelector<HTMLInputElement>('.sc-input')!;
    input.focus();
    click(document.querySelector('.sc-toggle')!);
    await waitFor(() =>
      expect(document.querySelector('.sc-input')!.parentElement!.className).toBe('sc-open'),
    );
    expect(document.querySelector('.sc-input')).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it('keeps the children of the component in a body that streams in after a change', async () => {
    const server = await import(file('spreadChildrenStream.brm.ts'));
    const { html, state, pending } = await renderParts(server.default, {});
    show(html + state);
    await startLoader();
    // A change before the body streams in, so the body updates from older values when it comes.
    click(document.querySelector('.sc-tone')!);
    await waitFor(() => expect(text('.sc-tone')).toBe('sc-b'));
    server.release('Ada');
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    const input = document.querySelector<HTMLInputElement>('.sc-streamed')!;
    input.focus();
    // The box gets the new class, and keeps the children that the server rendered.
    await waitFor(() =>
      expect(document.querySelector('.sc-streamed')!.parentElement!.className).toBe('sc-b'),
    );
    await new Promise((done) => setTimeout(done, 20));
    expect(document.querySelector('.sc-streamed')).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it('renders children that the server did not render at an insert, in a body that streams in later', async () => {
    const server = await import(file('spreadChildrenStream.brm.ts'));
    const { html, state, pending } = await renderParts(server.default, {});
    show(html + state);
    await startLoader();
    // The server renders 'none' in the body, and the change before it streams in shows the children.
    click(document.querySelector('.sc-tone')!);
    await waitFor(() => expect(text('.sc-tone')).toBe('sc-b'));
    server.release('Ada');
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    await waitFor(() => expect(text('.sc-pick')).toBe('Picked'));
  });

  it('renders children at another insert of the scope where the server rendered them', async () => {
    const server = await import(file('spreadChildrenStream.brm.ts'));
    const { html, state, pending } = await renderParts(server.default, {});
    show(html + state);
    await startLoader();
    // The server renders the children at the first insert of each, and the change moves them.
    click(document.querySelector('.sc-tone')!);
    await waitFor(() => expect(text('.sc-tone')).toBe('sc-b'));
    server.release('Ada');
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    await waitFor(() => expect(text('.sc-move-2')).toBe('Moved'));
    expect(text('.sc-move-1')).toBe('none');
    await waitFor(() => expect(text('.sc-twice-2')).toBe('Twice'));
    expect(text('.sc-twice-1')).toBe('Twice');
  });

  it('keeps the component in `as` that the server rendered, in a body that streams in later', async () => {
    const server = await import(file('spreadChildrenStream.brm.ts'));
    const { html, state, pending } = await renderParts(server.default, {});
    show(html + state);
    await startLoader();
    click(document.querySelector('.sc-tone')!);
    await waitFor(() => expect(text('.sc-tone')).toBe('sc-b'));
    server.release('Ada');
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    const target = document.querySelector('[data-target]')!;
    const input = document.querySelector<HTMLInputElement>('.sc-target')!;
    expect(input.parentElement).toBe(target);
    input.focus();
    await waitFor(() => expect(document.querySelector('[data-target]')!.className).toBe('sc-b'));
    await new Promise((done) => setTimeout(done, 20));
    expect(document.querySelector('[data-target]')).toBe(target);
    expect(document.querySelector('.sc-target')).toBe(input);
    expect(document.activeElement).toBe(input);
  });
});

describe('templates with components', () => {
  it('renders a component of a template that another component calls in the browser', async () => {
    await resume('tplComponentPage', {});
    click(document.querySelector('.tpl-add')!);
    await waitFor(() => expect(text('.tpl-item')).toBe('item 1'));
    expect(document.querySelector('[data-label]')!.className).toBe('tpl-dynamic');
  });
});

describe('a component in a prop', () => {
  it('renders in a block that the browser renders later', async () => {
    await resume('lateAsPage', {});
    expect(document.querySelector('.late')).toBeNull();
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('a.late')).not.toBeNull());
    click(document.querySelector('a.late')!);
    await waitFor(() => expect(text('.clicks')).toBe('1'));
  });

  it('renders in a new item of a list', async () => {
    await resume('lateEachPage', {});
    expect(document.querySelector('.item')).toBeNull();
    click(document.querySelector('.add')!);
    await waitFor(() => expect(document.querySelector('a.item')).not.toBeNull());
    expect(text('a.item')).toBe('Item 1');
    click(document.querySelector('a.item')!);
    await waitFor(() => expect(text('.clicks')).toBe('1'));
  });

  it('renders when it goes through two components', async () => {
    await resume('twoLevelAsPage', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('a.late')).not.toBeNull());
    click(document.querySelector('a.late')!);
    await waitFor(() => expect(text('.clicks')).toBe('1'));
  });

  it('renders when a context holds it', async () => {
    await resume('contextAsPage', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('a.late')).not.toBeNull());
    click(document.querySelector('a.late')!);
    await waitFor(() => expect(text('.clicks')).toBe('1'));
  });

  it('keeps the items of the server and of the browser through a reverse', async () => {
    await resume('hydratedEachPage', {});
    expect(document.querySelectorAll('a.item')).toHaveLength(1);
    click(document.querySelector('a.item')!);
    await waitFor(() => expect(text('.clicks')).toBe('1'));
    click(document.querySelector('.add')!);
    await waitFor(() => expect(document.querySelectorAll('a.item')).toHaveLength(2));
    click(document.querySelector('.rev')!);
    await waitFor(() => expect(text('a.item')).toBe('Item 2'));
    expect(document.querySelectorAll('a.item')).toHaveLength(2);
    expect(document.querySelectorAll('div.item')).toHaveLength(0);
    click(document.querySelectorAll('a.item')[1]!);
    await waitFor(() => expect(text('.clicks')).toBe('2'));
  });

  it('renders the component that a handler sets', async () => {
    await resume('swapAsPage', {});
    expect(document.querySelector('a.t')).not.toBeNull();
    click(document.querySelector('.swap')!);
    await waitFor(() => expect(document.querySelector('i.t')).not.toBeNull());
    expect(text('i.t')).toBe('T0');
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('i.t')).toBe('T1'));
  });
});

describe('templates inside blocks', () => {
  /** The names of the functions that each render function of the update part declares inside it. */
  function declared(name: string): string[][] {
    const code = readFileSync(join(output, `${name}.brm.client.update.ts`), 'utf8');
    const renders = code.split(/^export function /m).slice(1);
    return renders.map((render) =>
      [...render.matchAll(/^ {2}function (\w+)\(/gm)].map((m) => m[1]!),
    );
  }

  it('a component used in a template that sits inside a block is imported', async () => {
    await resume('templateNested', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('a.tpl')).not.toBeNull());
    expect(declared('templateNested').flat()).toEqual(['item']);
  });

  it('a component used in a template that sits inside a block two blocks deep is imported', async () => {
    await resume('templateNestedDeep', {});
    click(document.querySelector('.outer')!);
    click(document.querySelector('.inner')!);
    await waitFor(() => expect(document.querySelector('a.deep')).not.toBeNull());
    expect(declared('templateNestedDeep').flat()).toEqual(['item']);
  });

  it('a component used in a template that sits inside a block and in another template is imported', async () => {
    await resume('templateNestedTwice', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelectorAll('b.outer a.inner').length).toBe(2));
    expect(text('b.outer a.inner')).toBe('one');
    expect(declared('templateNestedTwice').flat().toSorted()).toEqual(['inner', 'outer']);
  });

  it('a template that sits inside a block in a loop reads the value of the loop', async () => {
    await resume('templateNestedLoop', {});
    click(document.querySelector('.on')!);
    await waitFor(() => expect(document.querySelectorAll('a.row').length).toBe(2));
    expect([...document.querySelectorAll('a.row')].map((node) => node.textContent)).toEqual([
      'a',
      'b',
    ]);
    expect(declared('templateNestedLoop').flat()).toEqual(['item']);
  });
});

describe('conditions that never change', () => {
  it('reads a condition of #else if that never changes, after one that does', async () => {
    await resume('elseIfPage', {});
    expect(text('.else-if')).toBe('first');
    click(document.querySelector('.else-if-toggle')!);
    await waitFor(() => expect(text('.else-if')).toBe('passed'));
  });
});

describe('writes from effects', () => {
  it('writes a bound prop from a listener that an effect adds', async () => {
    await resume('effectWriterPage', {});
    click(document.querySelector('.effect-on')!);
    await waitFor(() => expect(text('.effect-state')).toBe('true'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    document.dispatchEvent(new Event('effect-off'));
    await waitFor(() => expect(text('.effect-state')).toBe('false'));
  });
});

describe('removed portals', () => {
  it('removes the portal of a component, and runs its cleanups, when a block removes the component', async () => {
    await resume('removedPortal', {});
    click(document.querySelector('.portal-open')!);
    await waitFor(() => expect(document.querySelector('.owned-portal')).not.toBeNull());
    click(document.querySelector('.portal-remove')!);
    await waitFor(() => expect(document.querySelector('.portal-open')).toBeNull());
    expect(document.querySelector('.owned-portal')).toBeNull();
    expect(document.body.dataset.cleanups).toBe('1');
    delete document.body.dataset.cleanups;
  });
});

describe('children that a block inserts again', () => {
  const probe = (name: string) => document.querySelector<HTMLElement>(`.${name}`);
  const cleanups = () => Number(document.body.dataset.cleanups ?? 0);

  it('renders children of the server with new scopes each time a block shows them', async () => {
    delete document.body.dataset.cleanups;
    await resume('reinsertedChildren', {});
    click(probe('inline-probe')!);
    await waitFor(() => expect(probe('inline-probe')!.textContent).toBe('1:true'));
    // Closing destroys them, and runs their cleanups.
    click(document.querySelector('.toggle-inline')!);
    await waitFor(() => expect(probe('inline-probe')).toBeNull());
    expect(cleanups()).toBe(1);
    // Opening renders them again, with state of their own and a ref to the new element.
    click(document.querySelector('.toggle-inline')!);
    await waitFor(() => expect(probe('inline-probe')).not.toBeNull());
    expect(probe('inline-probe')!.textContent).toBe('');
    // A template that the children pass on renders with them.
    expect(text('.reinsert-label')).toBe('Named');
    click(probe('inline-probe')!);
    await waitFor(() => expect(probe('inline-probe')!.textContent).toBe('1:true'));
    delete document.body.dataset.cleanups;
  });

  it('renders children in a portal again each time it opens', async () => {
    delete document.body.dataset.cleanups;
    await resume('reinsertedChildren', {});
    for (let round = 1; round <= 2; round++) {
      click(document.querySelector('.toggle-portal')!);
      // oxlint-disable-next-line no-await-in-loop -- Each round opens the portal again.
      await waitFor(() => expect(probe('portal-probe')).not.toBeNull());
      expect(probe('portal-probe')!.textContent).toBe('');
      click(probe('portal-probe')!);
      // oxlint-disable-next-line no-await-in-loop -- The click reads the ref of this round.
      await waitFor(() => expect(probe('portal-probe')!.textContent).toBe('1:true'));
      click(document.querySelector('.toggle-portal')!);
      // oxlint-disable-next-line no-await-in-loop -- The portal closes before the next round.
      await waitFor(() => expect(probe('portal-probe')).toBeNull());
      expect(cleanups()).toBe(round);
    }
    delete document.body.dataset.cleanups;
  });
});

describe('components with nothing that changes, in a block that closes', () => {
  it('leaves no scope of a component that the browser rendered', async () => {
    await resume('staticLeak', {});
    const client = await import('../src/runtime/client.ts');
    // The scope of the page exists once the first event has loaded it.
    let before = -1;
    for (let round = 0; round < 4; round++) {
      click(document.querySelector('.static-toggle')!);
      // oxlint-disable-next-line no-await-in-loop -- Each round opens the block again.
      await waitFor(() => expect(document.querySelector('.static-leaf')).not.toBeNull());
      click(document.querySelector('.static-toggle')!);
      // oxlint-disable-next-line no-await-in-loop -- The block closes before the next round.
      await waitFor(() => expect(document.querySelector('.static-leaf')).toBeNull());
      before = round === 0 ? client.scopes.size : before;
      expect(client.scopes.size).toBe(before);
    }
    // Only the scope of the page is left.
    expect(before).toBe(1);
  });
});

describe('components with nothing that changes, in the items of a list', () => {
  it('keeps two scopes for each item that shows, and one for the page after the list empties', async () => {
    await resume('staticRows', {});
    const client = await import('../src/runtime/client.ts');
    const press = (name: string) => click(document.querySelector(`.rows-${name}`)!);
    const rows = () => document.querySelectorAll('.static-leaf').length;
    press('add');
    await waitFor(() => expect(rows()).toBe(1));
    // The page, and an item and its component.
    expect(client.scopes.size).toBe(3);
    for (let round = 0; round < 6; round++) {
      press('add');
      // oxlint-disable-next-line no-await-in-loop -- Each press waits for its item.
      await waitFor(() => expect(rows()).toBe(2));
      press('drop');
      // oxlint-disable-next-line no-await-in-loop -- Each press waits for its item.
      await waitFor(() => expect(rows()).toBe(1));
      expect(client.scopes.size).toBe(3);
    }
    press('clear');
    await waitFor(() => expect(rows()).toBe(0));
    expect(client.scopes.size).toBe(1);
  });
});

describe('components with nothing that changes, in an insert that fills an element', () => {
  it('leaves no scope of a component that the insert cleared, and keeps one that shows', async () => {
    await resume('staticInsert', {});
    const client = await import('../src/runtime/client.ts');
    const leaves = () => document.querySelectorAll('.insert-holder .static-leaf').length;
    let hidden = -1;
    for (let round = 0; round < 4; round++) {
      click(document.querySelector('.insert-next')!);
      // oxlint-disable-next-line no-await-in-loop -- Each click waits for its write.
      await waitFor(() => expect(leaves()).toBe(1));
      const shown = client.scopes.size;
      click(document.querySelector('.insert-next')!);
      // oxlint-disable-next-line no-await-in-loop -- Each click waits for its write.
      await waitFor(() => expect(leaves()).toBe(0));
      hidden = round === 0 ? client.scopes.size : hidden;
      expect(client.scopes.size).toBe(hidden);
      // A component that shows has its scope.
      expect(shown).toBeGreaterThan(hidden);
    }
  });
});

describe('a stopped loader', () => {
  it('starts nothing from markup that the core inserts after the stop', async () => {
    await resume('removedPortal', {});
    click(document.querySelector('.portal-open')!);
    await waitFor(() => expect(document.querySelector('.owned-portal')).not.toBeNull());
    const anchor = document.querySelector('template[b-client$="#k3"]')!.getAttribute('b-b')!;
    stop?.();
    stop = undefined;
    const client = await import('../src/runtime/client.ts');
    // The core inserts markup with the hooks of the loader that started it. Started again, the
    // template would add the portal a second time.
    client.portalTo(
      client.scopes.get(0)!,
      'body',
      () => `<template b-b="${anchor}" b-client="load=PortalOwner_1w2qt1f#k3"></template>`,
    );
    await new Promise((done) => setTimeout(done, 50));
    expect(document.querySelectorAll('.owned-portal')).toHaveLength(1);
  });
});

describe('portal targets', () => {
  it('moves the body of a #portal when its target changes', async () => {
    await resume('movingPortal', {});
    await waitFor(() => expect(document.querySelector('#left .moved')).not.toBeNull());
    click(document.querySelector('.move')!);
    await waitFor(() => expect(document.querySelector('#right .moved')).not.toBeNull());
    expect(document.querySelectorAll('.moved')).toHaveLength(1);
    click(document.querySelector('.move')!);
    await waitFor(() => expect(document.querySelector('#left .moved')).not.toBeNull());
    expect(document.querySelectorAll('.moved')).toHaveLength(1);
  });
});

describe('dynamic tags', () => {
  it('renders again when the tag changes on the client', async () => {
    await resume('switcher', {});
    expect(document.querySelector('h1.title')?.textContent).toBe('Title');
    click(document.querySelector('.level')!);
    await waitFor(() => expect(document.querySelector('h2.title')?.textContent).toBe('Title'));
    expect(document.querySelector('h1.title')).toBeNull();
  });

  it('switches between components on the client', async () => {
    await resume('switcher', {});
    expect(text('span.info')).toBe('Hello');
    click(document.querySelector('.kind')!);
    await waitFor(() => expect(text('em.tag')).toBe('Hello'));
    expect(document.querySelector('span.info')).toBeNull();
    click(document.querySelector('.kind')!);
    await waitFor(() => expect(text('span.info')).toBe('Hello'));
  });
});

describe('style variables on dynamic tags', () => {
  it('sets and updates the style variables on a top-level dynamic tag', async () => {
    await resume('styledDynamic', {});
    const box = document.querySelector<HTMLElement>('.box')!;
    expect(box.getAttribute('style')).toMatch(/^--s-\w+-0:12px;color: red$/);
    click(document.querySelector('.grow')!);
    await waitFor(() =>
      expect(box.style.getPropertyValue(box.getAttribute('style')!.split(':')[0]!)).toBe('13px'),
    );
  });
});

describe('classes with a spread', () => {
  it('keeps the class of a spread when the class of the element changes', async () => {
    await resume('classSpread', {});
    const box = document.querySelector<HTMLElement>('.box')!;
    expect(box.className).toBe('box caller');
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(box.className).toBe('box flag caller'));
  });
});

describe('style variables with a spread', () => {
  it('keeps the style that a spread passes on, next to the style variables', async () => {
    await resume('spreadStyled', {});
    const box = document.querySelector<HTMLElement>('div.box')!;
    const tag = document.querySelector<HTMLElement>('section.tag')!;
    // The style of the spread replaces the element's own, as a later attribute does.
    expect(box.getAttribute('style')).toMatch(/^--s-\w+-0:12px;margin: 2px$/);
    expect(tag.getAttribute('style')).toMatch(/^--s-\w+-0:12px;margin: 2px$/);
    click(document.querySelector('.grow')!);
    const name = box.getAttribute('style')!.split(':')[0]!;
    await waitFor(() => expect(box.style.getPropertyValue(name)).toBe('13px'));
    expect(tag.style.getPropertyValue(name)).toBe('13px');
    expect(box.style.margin).toBe('2px');
    // A new style from the spread keeps the style variables.
    click(document.querySelector('.wider')!);
    await waitFor(() => expect(box.style.margin).toBe('3px'));
    await waitFor(() => expect(tag.style.margin).toBe('3px'));
    expect(box.style.getPropertyValue(name)).toBe('13px');
    expect(tag.style.getPropertyValue(name)).toBe('13px');
  });

  it('removes the style that a spread drops, on its first update, and keeps the variables', async () => {
    await resume('spreadStyled', {});
    const box = document.querySelector<HTMLElement>('div.box')!;
    const tag = document.querySelector<HTMLElement>('section.tag')!;
    const name = tag.getAttribute('style')!.split(':')[0]!;
    click(document.querySelector('.flat')!);
    await waitFor(() => expect(box.style.margin).toBe(''));
    // The element with no style of its own drops the spread's too.
    await waitFor(() => expect(tag.style.margin).toBe(''));
    expect(tag.style.getPropertyValue(name)).toBe('12px');
    expect(box.style.color).toBe('red');
  });
});

describe('function props that return values', () => {
  it('returns the result of a function prop in a memo, in markup and in a handler', async () => {
    await resume('valueFilter', {});
    const shown = document.querySelector('.shown')!;
    const marks = () => [...document.querySelectorAll('li')].map((item) => item.textContent);
    expect(shown.textContent).toBe('2,4');
    click(document.querySelector('.more')!);
    await waitFor(() => expect(marks()).toEqual(['dropped', 'kept', 'dropped', 'kept', 'dropped']));
    expect(shown.textContent).toBe('2,4');
    click(document.querySelector('.more')!);
    await waitFor(() => expect(shown.textContent).toBe('2,4,6'));
    expect(marks().at(-1)).toBe('kept');
    click(document.querySelector('.pick')!);
    await waitFor(() => expect(document.querySelector('.picked')!.textContent).toBe('true'));
  });
});

describe('imported function props', () => {
  it('pass a function of a module, on the server render and after resume', async () => {
    await resume('importedFilter', {});
    const marks = () => [...document.querySelectorAll('li')].map((item) => item.textContent);
    expect(text('.shown')).toBe('2,4');
    click(document.querySelector('.more')!);
    await waitFor(() => expect(marks()).toEqual(['dropped', 'kept', 'dropped', 'kept', 'dropped']));
    click(document.querySelector('.pick')!);
    await waitFor(() => expect(text('.picked')).toBe('false'));
  });

  it('pass a function of a module to a component that the browser renders', async () => {
    await resume('importedFilterLater', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.shown')).toBe('2,4'));
    click(document.querySelector('.more')!);
    await waitFor(() => expect(text('.shown')).toBe('2,4'));
    click(document.querySelector('.more')!);
    await waitFor(() => expect(text('.shown')).toBe('2,4,6'));
    click(document.querySelector('.pick')!);
    await waitFor(() => expect(text('.picked')).toBe('true'));
  });
});

describe('spreads and attributes of other code', () => {
  it('keeps an attribute that a $client callback set when the spread updates', async () => {
    await resume('spreadKeeps', {});
    const box = document.querySelector('.box')!;
    expect(box.getAttribute('b-s')).toBe('class title');
    await waitFor(() => expect(box.getAttribute('aria-controls')).toBe('menu'));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(box.getAttribute('title')).toBe('count 1'));
    expect(box.getAttribute('aria-controls')).toBe('menu');
  });
});

describe('b- attributes in data', () => {
  it('are not written by a spread, on the server or in the browser', async () => {
    await resume('spreadForged', {});
    const box = document.querySelector('.box')!;
    const forwarded = document.querySelector('.forwarded')!;
    for (const element of [box, forwarded]) {
      expect(element.getAttribute('title')).toBe('count 0');
      expect(element.getAttribute('b-on') ?? '').not.toContain('Other');
      expect(element.getAttribute('b-b') ?? '').not.toMatch(/^0:9$/);
    }
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(box.getAttribute('title')).toBe('count 1'));
    for (const element of [box, forwarded]) {
      expect(element.getAttribute('b-on') ?? '').not.toContain('Other');
      expect(element.getAttribute('b-b') ?? '').not.toMatch(/^0:10$/);
    }
  });
});

describe('windowed lists', () => {
  /**
   * Lays out the scroll boxes and the spacers, as a browser would, with rows 30 pixels tall.
   * `.scroll` scrolls by `scroll`, and `.inner` by `inner`. A `.wrap` around a list is as tall
   * as its content.
   */
  function layout(scroll: { top: number; height?: number }, inner: { top: number } = { top: 0 }) {
    const original = Element.prototype.getBoundingClientRect;
    const box = (top: number, height: number) =>
      ({
        top,
        bottom: top + height,
        height,
        left: 0,
        right: 0,
        width: 0,
        x: 0,
        y: top,
      }) as DOMRect;
    const scrolls = (element: Element) =>
      element.classList.contains('scroll') || element.classList.contains('inner');
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.classList.contains('scroll')) {
        return box(0, scroll.height ?? 120);
      }
      if (this.classList.contains('inner')) {
        return box(0, 120);
      }
      if (this.classList.contains('wrap')) {
        return box(0, 600);
      }
      const place = this.getAttribute('data-window');
      if (place) {
        const before = this.parentElement!.querySelector<HTMLElement>('[data-window=before]')!;
        const rows = Array.from(this.parentElement!.children).filter((child) =>
          /\b(row|irow|group)\b/.test(child.className),
        ).length;
        const owner = this.closest('.inner, .scroll');
        const start = -(owner?.classList.contains('inner') ? inner.top : scroll.top);
        const beforeHeight = parseFloat(before.style.height) || 0;
        return place === 'before'
          ? box(start, beforeHeight)
          : box(
              start + beforeHeight + rows * 30,
              parseFloat((this as HTMLElement).style.height) || 0,
            );
      }
      return original.call(this);
    });
    // A scroll box has more to scroll than it shows, and a wrapper is as tall as its content.
    // The height of a scroll box, and of what it scrolls, for the elements of the fixtures.
    const sized = (element: Element, box: number): number => {
      if (element.classList.contains('wrap')) {
        return 600;
      }
      return scrolls(element) ? box : 0;
    };
    const sizes = {
      clientHeight(this: Element) {
        return sized(this, scroll.height ?? 120);
      },
      scrollHeight(this: Element) {
        return sized(this, 3000);
      },
    };
    for (const [name, get] of Object.entries(sizes)) {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name);
      Object.defineProperty(HTMLElement.prototype, name, { get, configurable: true });
      onTestFinished(() => {
        if (original) {
          Object.defineProperty(HTMLElement.prototype, name, original);
        } else {
          delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name];
        }
      });
    }
  }

  it('render the first items on the server, and the items in view in the browser', async () => {
    const scroll = { top: 0 };
    layout(scroll);
    await resume('windowed', {});
    // The server rendered the first 6, and spacers for the height of the rest.
    const after = document.querySelector<HTMLElement>('[data-window=after]')!;
    expect(after.tagName).toBe('LI');
    expect(after.getAttribute('aria-hidden')).toBe('true');
    // The window draws: the 4 in view, and 3 more after.
    await waitFor(() => expect(document.querySelectorAll('.row')).toHaveLength(7));
    expect(after.style.height).toBe(`${(100 - 7) * 30}px`);
    // A scroll renders the items that come into view, and the spacer before takes the rest.
    scroll.top = 30 * 50;
    document.querySelector('.scroll')!.dispatchEvent(new Event('scroll'));
    await waitFor(() => expect(document.querySelector('.row-50')).not.toBeNull());
    expect(document.querySelector('.row-0')).toBeNull();
    expect(document.querySelector<HTMLElement>('[data-window=before]')!.style.height).toBe(
      `${47 * 30}px`,
    );
  });

  it('take the tag of their spacers from the element where a component inserts them', async () => {
    await resume('windowedChildren', {});
    const before = document.querySelector('[data-window=before]')!;
    expect(before.tagName).toBe('TR');
    expect(before.parentElement!.classList.contains('win-body')).toBe(true);
    expect(document.querySelector('[data-window=after]')!.tagName).toBe('TR');
  });

  it('keep the state of an item that leaves the view, while it is in the list', async () => {
    const scroll = { top: 0 };
    layout(scroll);
    await resume('windowed', {});
    await waitFor(() => expect(document.querySelectorAll('.row')).toHaveLength(7));
    click(document.querySelector('.pick-1')!);
    await waitFor(() => expect(text('.pick-1')).toBe('Row 1 1'));
    scroll.top = 30 * 50;
    document.querySelector('.scroll')!.dispatchEvent(new Event('scroll'));
    await waitFor(() => expect(document.querySelector('.row-1')).toBeNull());
    scroll.top = 0;
    document.querySelector('.scroll')!.dispatchEvent(new Event('scroll'));
    await waitFor(() => expect(document.querySelector('.row-1')).not.toBeNull());
    expect(text('.pick-1')).toBe('Row 1 1');
    // An item that the list drops goes, and the window shows the next ones.
    click(document.querySelector('.drop')!);
    await waitFor(() => expect(document.querySelector('.row-0')).toBeNull());
    expect(document.querySelector('.row-1')).not.toBeNull();
  });

  /** Scrolls the box, and waits for the frame that draws. */
  async function scrollTo(selector: string, scroll: { top: number }, top: number) {
    scroll.top = top;
    document.querySelector(selector)!.dispatchEvent(new Event('scroll'));
    await new Promise((done) => requestAnimationFrame(() => done(undefined)));
  }

  it('show the #else body only for an empty list, not when no item is in view', async () => {
    const scroll = { top: 0 };
    layout(scroll);
    await resume('windowedElse', {});
    await waitFor(() => expect(document.querySelector('.row-0')).not.toBeNull());
    await scrollTo('.scroll', scroll, 30 * 500);
    await waitFor(() => expect(document.querySelector('.row-0')).toBeNull());
    expect(document.querySelector('.none')).toBeNull();
    await scrollTo('.scroll', scroll, 0);
    await waitFor(() => expect(document.querySelector('.row-0')).not.toBeNull());
    expect(document.querySelector('.none')).toBeNull();
  });

  it('keys the items by their index in the whole list, also after a scroll', async () => {
    const scroll = { top: 0 };
    layout(scroll);
    await resume('windowedIndex', {});
    await waitFor(() => expect(document.querySelectorAll('.row')).toHaveLength(7));
    click(document.querySelector('.pick-1')!);
    await waitFor(() => expect(text('.pick-1')).toBe('Row 1 1'));
    await scrollTo('.scroll', scroll, 30 * 50);
    await waitFor(() => expect(document.querySelector('.row-50')).not.toBeNull());
    // The rows that come into view have no state of rows that left.
    expect(text('.pick-48')).toBe('Row 48 0');
    expect(text('.pick-50')).toBe('Row 50 0');
    await scrollTo('.scroll', scroll, 0);
    await waitFor(() => expect(document.querySelector('.row-1')).not.toBeNull());
    expect(text('.pick-1')).toBe('Row 1 1');
  });

  it('keep updating a nested window while its item is out of the page for a while', async () => {
    const scroll = { top: 0 };
    const inner = { top: 0 };
    layout(scroll, inner);
    await resume('windowedNested', {});
    await waitFor(() => expect(document.querySelector('.irow-0-0')).not.toBeNull());
    // The group leaves the view, and the window is resized meanwhile.
    await scrollTo('.scroll', scroll, 30 * 12);
    await waitFor(() => expect(document.querySelector('.group-0')).toBeNull());
    window.dispatchEvent(new Event('resize'));
    await new Promise((done) => requestAnimationFrame(() => done(undefined)));
    await scrollTo('.scroll', scroll, 0);
    await waitFor(() => expect(document.querySelector('.group-0')).not.toBeNull());
    await scrollTo('.inner-0', inner, 30 * 40);
    await waitFor(() => expect(document.querySelector('.irow-0-40')).not.toBeNull());
  });

  it('scroll, update and close a windowed list in a row of a windowed list', async () => {
    const scroll = { top: 0 };
    const inner = { top: 0 };
    layout(scroll, inner);
    await resume('windowedPair', {});
    // Both windows drew: the 4 in view, and 3 more after, of the outer list and of each inner one.
    await waitFor(() => expect(document.querySelectorAll('.group')).toHaveLength(7));
    await waitFor(() => expect(firstGroup().querySelectorAll('.irow')).toHaveLength(7));
    // The inner list scrolls alone.
    await scrollTo('.inner', inner, 30 * 40);
    await waitFor(() => expect(firstGroup().textContent).toContain('0:Row 40'));
    expect(document.querySelectorAll('.group')).toHaveLength(7);
    // The outer list scrolls, and a row that comes into view starts its own window.
    inner.top = 0;
    await scrollTo('.scroll', scroll, 30 * 12);
    await waitFor(() => expect(firstGroup().textContent).toContain('9:Row 0'));
    await scrollTo('.inner', inner, 30 * 40);
    await waitFor(() => expect(firstGroup().textContent).toContain('9:Row 40'));
    // The inner lists update.
    click(document.querySelector('.rename')!);
    await waitFor(() => expect(firstGroup().textContent).toContain('9:New 40'));
    // The outer list updates its rows, and each keeps its inner list.
    click(document.querySelector('.retitle')!);
    await waitFor(() => expect(firstGroup().textContent).toContain('Team 9'));
    expect(firstGroup().textContent).toContain('9:New 40');
    // The inner lists close, and the outer list still scrolls.
    click(document.querySelector('.close-inner')!);
    await waitFor(() => expect(document.querySelector('.irow')).toBeNull());
    window.dispatchEvent(new Event('resize'));
    await scrollTo('.scroll', scroll, 0);
    await waitFor(() => expect(document.querySelectorAll('.group')).toHaveLength(7));
    expect(document.querySelector('.irow')).toBeNull();
    // A row that was out of view at the update shows the new title.
    expect(firstGroup().textContent).toContain('Team 0');
    click(document.querySelector('.close-outer')!);
    await waitFor(() => expect(document.querySelector('.group')).toBeNull());
  });

  it('scroll, update and close windowed lists in two blocks of one component', async () => {
    const scroll = { top: 0 };
    const inner = { top: 0 };
    layout(scroll, inner);
    await resume('windowedSiblings', {});
    await waitFor(() => expect(document.querySelectorAll('.row')).toHaveLength(7));
    await waitFor(() => expect(document.querySelectorAll('.irow')).toHaveLength(7));
    await scrollTo('.scroll', scroll, 30 * 50);
    await waitFor(() => expect(text('.scroll')).toContain('Row 50'));
    expect(text('.inner')).toContain('Row 0');
    await scrollTo('.inner', inner, 30 * 70);
    await waitFor(() => expect(text('.inner')).toContain('Row 70'));
    expect(text('.scroll')).toContain('Row 50');
    click(document.querySelector('.rename')!);
    await waitFor(() => expect(text('.scroll')).toContain('New 50'));
    expect(text('.inner')).toContain('New 70');
    click(document.querySelector('.close-left')!);
    await waitFor(() => expect(document.querySelector('.scroll')).toBeNull());
    await scrollTo('.inner', inner, 30 * 20);
    await waitFor(() => expect(text('.inner')).toContain('New 20'));
    click(document.querySelector('.close-right')!);
    await waitFor(() => expect(document.querySelector('.inner')).toBeNull());
  });

  it('draws again when the box that scrolls the list changes its size', async () => {
    const observers: (() => void)[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          observers.push(callback);
        }
        observe() {}
        disconnect() {}
        unobserve() {}
      },
    );
    const scroll = { top: 0, height: 120 };
    layout(scroll);
    await resume('windowed', {});
    await waitFor(() => expect(document.querySelectorAll('.row')).toHaveLength(7));
    expect(observers.length).toBeGreaterThan(0);
    scroll.height = 300;
    for (const callback of observers) {
      callback();
    }
    await waitFor(() => expect(document.querySelectorAll('.row')).toHaveLength(13));
  });

  it('takes the box that scrolls vertically, not a wrapper that has no height', async () => {
    const scroll = { top: 0 };
    layout(scroll);
    await resume('windowedWrapped', {});
    await waitFor(() => expect(document.querySelectorAll('.row')).toHaveLength(7));
    await scrollTo('.scroll', scroll, 30 * 50);
    await waitFor(() => expect(document.querySelector('.row-50')).not.toBeNull());
  });
});

describe('blocks in children', () => {
  it('render the bodies that the browser adds with the contexts where the children are', async () => {
    await resume('blockInChildren', {});
    expect(text('.item-a')).toBe('boxed');
    click(document.querySelector('.add')!);
    await waitFor(() => expect(text('.item-b')).toBe('boxed'));
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.later')).toBe('boxed'));
  });

  it('follow the component that gets them through components that pass them on', async () => {
    await resume('blockPassed', {});
    expect(text('.item-a')).toBe('boxed');
    click(document.querySelector('.add')!);
    await waitFor(() => expect(text('.item-b')).toBe('boxed'));
  });

  it('render an #offscreen body that shows the first time with the contexts there', async () => {
    await resume('offscreenInChildren', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.off')).toBe('boxed'));
  });

  it('render a #client body with the contexts there', async () => {
    await resume('clientInChildren', {});
    await waitFor(() => expect(text('.later')).toBe('boxed'));
  });

  it('render the bodies of a #try again with the contexts there', async () => {
    await resume('tryInChildren', {});
    expect(text('.ok')).toBe('boxed');
    click(document.querySelector('.throw')!);
    await waitFor(() => expect(text('.caught')).toBe('boxed'));
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(text('.ok')).toBe('boxed'));
  });

  it('render a #portal body that moves with the contexts there', async () => {
    await resume('portalInChildren', {});
    await waitFor(() => expect(text('#left .moved')).toBe('boxed'));
    click(document.querySelector('.move')!);
    await waitFor(() => expect(text('#right .moved')).toBe('boxed'));
  });
});

describe('cloned markup', () => {
  it('builds the blocks that never update inside a clone, and its handlers run', async () => {
    await resume('clonedStatic', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('.box i')).toBe('a'));
    expect([...document.querySelectorAll('.box i')].map((item) => item.textContent)).toEqual([
      'a',
      'b',
    ]);
    expect(document.querySelector('.wide')).not.toBeNull();
    expect(document.querySelector('.narrow')).toBeNull();
    click(document.querySelector('.count')!);
    await waitFor(() => expect(text('.count')).toBe('1'));
  });

  it('fills the blocks inside a clone, which update in place after', async () => {
    await resume('clonedBlocks', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('.items')).toBe('ab'));
    expect(document.querySelector('.more')).not.toBeNull();
    const first = document.querySelector('.items li')!;
    click(document.querySelector('.add')!);
    await waitFor(() => expect(text('.items')).toBe('abc'));
    // The list kept the items that stay.
    expect(document.querySelector('.items li')).toBe(first);
    click(document.querySelector('.less')!);
    await waitFor(() => expect(document.querySelector('.more')).toBeNull());
    click(document.querySelector('.less')!);
    await waitFor(() => expect(document.querySelector('.more')).not.toBeNull());
    // Closed and opened again, the clone fills its blocks with the values of now.
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.box')).toBeNull());
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('.items')).toBe('abc'));
  });

  it('writes the text of an insert in a clone, and updates the text node that it keeps', async () => {
    await resume('clonedText', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('.hello')).toBe('Hello Ada, you have 1 items.'));
    const hello = document.querySelector('.hello')!;
    // The clone holds a text node in place of each insert, and no markers.
    expect([...hello.childNodes].map((node) => node.nodeType)).toEqual([3, 3, 3, 3, 3]);
    const name = hello.childNodes[1]!;
    // At the end of its element, the text node is the last child, with no comment either.
    const last = document.querySelector('.last')!;
    expect([...last.childNodes].map((node) => node.nodeType)).toEqual([3, 3]);
    click(document.querySelector('.rename')!);
    await waitFor(() => expect(text('.hello')).toBe('Hello Ada!, you have 2 items.'));
    expect(hello.childNodes[1]).toBe(name);
    expect(text('.last')).toBe('Bye Ada!');
  });
});

describe('cloned handlers', () => {
  it('find their scope from an element around them that has an anchor', async () => {
    await resume('clonedHandlers', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.go')).not.toBeNull());
    click(document.querySelector('.go')!);
    await waitFor(() => expect(text('.hits')).toBe('1'));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('section.on')).not.toBeNull());
    click(document.querySelector('.go')!);
    await waitFor(() => expect(text('.hits')).toBe('2'));
  });
});

describe('cloned SVG', () => {
  it('parses children, components and dynamic tags inside SVG as SVG', async () => {
    await resume('clonedForeign', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.box')).not.toBeNull());
    const svg = 'http://www.w3.org/2000/svg';
    // Children that a component puts inside its <svg>.
    expect(document.querySelector('.child')!.namespaceURI).toBe(svg);
    // A component whose top element is an SVG element, inside an <svg>.
    expect(document.querySelector('.dot')!.namespaceURI).toBe(svg);
    // A dynamic tag inside an <svg>.
    expect(document.querySelector('.shape')!.namespaceURI).toBe(svg);
    // A spread on an SVG element keeps the case of its names.
    expect(document.querySelector('.icon')!.getAttribute('viewBox')).toBe('0 0 10 10');
    expect(document.querySelector('.icon')!.hasAttribute('viewbox')).toBe(false);
  });

  it('parses a body that starts with an ambiguous element inside SVG as SVG', async () => {
    await resume('clonedForeignTry', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.in-try')).not.toBeNull());
    const svg = 'http://www.w3.org/2000/svg';
    // A `#try` body and an `#if` body that start with `<a>`, which HTML puts in the HTML namespace.
    expect(document.querySelector('.in-try')!.namespaceURI).toBe(svg);
    expect(document.querySelector('.in-try circle')!.namespaceURI).toBe(svg);
    expect(document.querySelector('.in-if')!.namespaceURI).toBe(svg);
  });

  it('keeps SVG for an ambiguous top element of a body, a component and an item', async () => {
    await resume('clonedForeignAnchor', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.in-for')).not.toBeNull());
    const svg = 'http://www.w3.org/2000/svg';
    expect(document.querySelector('.in-if')!.namespaceURI).toBe(svg);
    expect(document.querySelector('.comp')!.namespaceURI).toBe(svg);
    expect(document.querySelector('.in-for')!.namespaceURI).toBe(svg);
    expect(document.querySelector('.nest')!.namespaceURI).toBe(svg);
    // An element inside an ambiguous `<a>` renders too.
    expect(document.querySelector('.nest .em')).not.toBeNull();
    click(document.querySelector('.more')!);
    await waitFor(() => expect(document.querySelectorAll('.in-for')).toHaveLength(2));
    for (const item of document.querySelectorAll('.in-for')) {
      expect(item.namespaceURI).toBe(svg);
    }
  });

  it('puts an insert after a void element, not inside it', async () => {
    await resume('clonedForeign', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('.check')).not.toBeNull());
    expect(text('.check')).toBe('Remember me');
    expect(document.querySelector('.check input')!.childNodes).toHaveLength(0);
  });
});

describe('a spread that writes nothing on the server', () => {
  it('keeps the attributes that other code set on its first update', async () => {
    await resume('spreadEmpty', {});
    const box = document.querySelector<HTMLElement>('.wrap > div')!;
    await waitFor(() => expect(box.getAttribute('aria-controls')).toBe('menu'));
    click(document.querySelector('.fill')!);
    await waitFor(() => expect(box.getAttribute('title')).toBe('Full'));
    expect(box.getAttribute('aria-controls')).toBe('menu');
  });
});

describe('templates called again', () => {
  it('update in place with their new arguments, and keep their elements', async () => {
    await resume('templateInPlace', {});
    const lines = () => [...document.querySelectorAll<HTMLElement>('.line')];
    const first = lines()[0]!;
    expect(lines().map((item) => item.textContent)).toEqual(['a', 'b']);
    click(document.querySelector('.rename')!);
    await waitFor(() => expect(lines().map((item) => item.textContent)).toEqual(['a!', 'b!']));
    // The server rendered the element, and it stays.
    expect(lines()[0]).toBe(first);
    click(document.querySelector('.add')!);
    await waitFor(() => expect(lines()).toHaveLength(3));
    const added = lines()[2]!;
    expect(added.dataset.index).toBe('2');
    click(document.querySelector('.rename')!);
    await waitFor(() =>
      expect(lines().map((item) => item.textContent)).toEqual(['a!!', 'b!!', 'new!']),
    );
    // The browser rendered this one, and it stays too.
    expect(lines()[2]).toBe(added);
    expect(lines()[0]).toBe(first);
  });

  it('render again after the insert showed something else', async () => {
    await resume('templateToggled', {});
    const slot = () => document.querySelector('.slot')!.textContent;
    expect(slot()).toBe('1');
    click(document.querySelector('.tg')!);
    await waitFor(() => expect(slot()).toBe('none'));
    click(document.querySelector('.inc')!);
    click(document.querySelector('.tg')!);
    await waitFor(() => expect(slot()).toBe('2'));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(slot()).toBe('3'));
  });

  it('do not update another template of the same component in place', async () => {
    await resume('templateSwitched', {});
    const shown = () => {
      const element = document.querySelector('.slot > span')!;
      return `${element.className} ${element.textContent}`;
    };
    expect(shown()).toBe('tb B1');
    click(document.querySelector('.flip')!);
    await waitFor(() => expect(shown()).toBe('ta A1'));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(shown()).toBe('ta A2'));
    click(document.querySelector('.flip')!);
    await waitFor(() => expect(shown()).toBe('tb B2'));
  });
});

describe('function props in markup that the browser renders', () => {
  it('return their results, in a memo, in markup and in a handler', async () => {
    await resume('valueFilterLater', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.shown')).toBe('2,4'));
    const marks = () => [...document.querySelectorAll('li')].map((item) => item.textContent);
    expect(marks()).toEqual(['dropped', 'kept', 'dropped', 'kept']);
    click(document.querySelector('.more')!);
    click(document.querySelector('.more')!);
    await waitFor(() => expect(text('.shown')).toBe('2,4,6'));
    click(document.querySelector('.pick')!);
    await waitFor(() => expect(text('.picked')).toBe('true'));
  });
});

describe('memos that read state through a function prop', () => {
  it('runs again when the state that the function reads changes', async () => {
    await resume('fnReadSync', {});
    expect(text('.title')).toBe('ADA');
    click(document.querySelector('.next')!);
    await waitFor(() => expect(text('.live')).toBe('grace'));
    await waitFor(() => expect(text('.title')).toBe('GRACE'));
  });

  it('runs an effect of the child again when the state that the function reads changes', async () => {
    const log: string[] = [];
    (globalThis as { fnReadLog?: string[] }).fnReadLog = log;
    await resume('fnReadEffect', {});
    click(document.querySelector('.next')!);
    await waitFor(() => expect(log.at(-1)).toBe('grace'));
  });

  it('keeps the prop live when the function writes inside $untrack', async () => {
    await resume('fnReadUntrack', {});
    click(document.querySelector('.next')!);
    await waitFor(() => expect(text('.live')).toBe('grace'));
    await waitFor(() => expect(text('.title')).toBe('GRACE'));
  });

  it('keeps the function and the writes when $untrack wraps a prop value', async () => {
    await resume('fnUntrackProp', {});
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.shown')).toBe('ada'));
    // The handler writes the state that the function reads.
    click(document.querySelector('.next')!);
    // The prop is fixed, so the child reads the current value when it runs.
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.shown')).toBe('grace'));
  });

  it('does not loop when a callback that writes state is called from a child effect', async () => {
    const counter = globalThis as { fnReadRuns?: number };
    counter.fnReadRuns = 0;
    await resume('fnReadCallback', {});
    await waitFor(() => expect(text('.total')).toBe('0'));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('.total')).toBe('1'));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('.total')).toBe('3'));
    await new Promise((done) => setTimeout(done, 100));
    expect(counter.fnReadRuns).toBeLessThanOrEqual(3);
  });

  it('does not loop when a callback writes through a context function', async () => {
    const counter = globalThis as { fnReadRuns?: number };
    counter.fnReadRuns = 0;
    await resume('fnReadContext', {});
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('.total')).toBe('1'));
    await new Promise((done) => setTimeout(done, 100));
    expect(counter.fnReadRuns).toBeLessThanOrEqual(2);
  });

  it('does not run an effect again on its own write through a context writer', async () => {
    const counter = globalThis as { writerRuns?: number };
    counter.writerRuns = 0;
    await resume('ctxWriterLoop', {});
    await waitFor(() => expect(text('.total')).toBe('0'));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('.total')).toBe('1'));
    await new Promise((done) => setTimeout(done, 100));
    // The effect ran on the server, so the browser runs it once, for the click.
    expect(counter.writerRuns).toBe(1);
    expect(text('.total')).toBe('1');
  });

  it('keeps markup, a memo and an effect on a store of a context live', async () => {
    await resume('ctxReader', {});
    await waitFor(() => expect(text('.markup')).toBe('0'));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('.markup')).toBe('1'));
    await waitFor(() => expect(text('.memo')).toBe('2'));
    await waitFor(() => expect(text('.effect')).toBe('1'));
  });

  it('runs again when the function prop is an arrow in the markup', async () => {
    await resume('fnReadArrow', {});
    expect(text('.title')).toBe('ADA LOVELACE');
    click(document.querySelector('.next')!);
    await waitFor(() => expect(text('.title')).toBe('GRACE LOVELACE'));
    expect(text('.live')).toBe('grace lovelace');
  });

  it('runs again when the child is rendered in the browser', async () => {
    await resume('fnReadLater', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.title')).toBe('ADA'));
    click(document.querySelector('.next')!);
    await waitFor(() => expect(text('.live')).toBe('grace'));
    await waitFor(() => expect(text('.title')).toBe('GRACE'));
  });

  it('runs again when a memo that the function reads loads a new value', async () => {
    const server = await import(file('fnReadAsync.brm.ts'));
    const { html, state, pending } = await renderParts(server.default, {});
    show(html + state);
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    await startLoader();
    await waitFor(() => expect(text('.title')).toBe('USER1'));
    click(document.querySelector('.next')!);
    await waitFor(() => expect(text('.live')).toBe('user2'));
    await waitFor(() => expect(text('.title')).toBe('USER2'));
  });
});

describe('shorthand handlers', () => {
  it('runs a handler that a shorthand gives an element', async () => {
    await resume('shorthandHandler', {});
    expect(document.querySelector('.go')!.getAttribute('b-on')).toMatch(/^click=/);
    click(document.querySelector('.go')!);
    await waitFor(() => expect(text('.go')).toBe('1'));
  });
});

describe('effect order', () => {
  it('runs an effect once per write, after the markup updates', async () => {
    const log: string[] = [];
    (globalThis as { effectLog?: string[] }).effectLog = log;
    await resume('effects', {});
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(log).toEqual(['2 3 1']));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(log).toEqual(['2 3 1', '4 6 2']));
  });
});

describe('effect cleanups', () => {
  it('does not run an effect again for a value that only its cleanup reads', async () => {
    const log: string[] = [];
    (globalThis as { cleanupLog?: string[] }).cleanupLog = log;
    await resume('effectCleanup', {});
    click(document.querySelector('.a')!);
    await waitFor(() => expect(log).toEqual(['run 1']));
    click(document.querySelector('.b')!);
    await waitFor(() => expect(text('.b-value')).toBe('1'));
    expect(log).toEqual(['run 1']);
    click(document.querySelector('.a')!);
    await waitFor(() => expect(log).toEqual(['run 1', 'clean 1', 'run 2']));
  });
});

describe('a page that arrived by client navigation', () => {
  /** Leaves the first page for a route of the same layout, then leaves that route for a third one. */
  async function leaveArrived(startCore: boolean): Promise<string[]> {
    const log: string[] = [];
    (globalThis as { arrivedLog?: string[] }).arrivedLog = log;
    onTestFinished(() => {
      delete (globalThis as { arrivedLog?: string[] }).arrivedLog;
      history.replaceState({}, '', '/');
    });
    history.replaceState(null, '', '/');
    vi.resetModules();
    const counter = await import(file('counter.brm.ts'));
    const arrived = await import(file('arrivedCleanups.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    const first = await runtime.render(counter.default, {}, { base: 1, route: 'root' });
    const second = await runtime.render(
      arrived.default,
      {},
      { base: Number(/b-next="(\d+)"/.exec(first.state)![1]), route: 'root' },
    );
    const third = await runtime.render(
      counter.default,
      {},
      { base: Number(/b-next="(\d+)"/.exec(second.state)![1]), route: 'root' },
    );
    const links = '<a class="to-b" href="/b">B</a><a class="to-c" href="/c">C</a>';
    const pages = new Map([
      ['/b', { route: second, root: Number(/b-root="(\d+)"/.exec(second.state)![1]) }],
      ['/c', { route: third, root: Number(/b-root="(\d+)"/.exec(third.state)![1]) }],
    ]);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input, 'http://localhost/').pathname;
        const { route, root } = pages.get(url)!;
        return new Response(
          `<!doctype html><html><head></head><body>${links}${region(url, root, route.html)}${route.state}</body></html>`,
          { headers: { 'content-type': 'text/html' } },
        );
      }),
    );
    show(`${links}${region('/', 1, first.html)}${first.state}`);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    if (startCore) {
      click(document.querySelector('button')!);
    }
    await waitFor(() => expect(text('p')).toBe(startCore ? '1 / 2' : '0 / 0'));
    // The test DOM does not run the state records that navigation adds, so they run as they come.
    const records = new MutationObserver((changes) => {
      for (const change of changes) {
        for (const node of change.addedNodes) {
          if (node.nodeName === 'SCRIPT' && (node as Element).hasAttribute('b-roots')) {
            run(node as Element);
          }
        }
      }
    });
    records.observe(document.body, { childList: true });
    onTestFinished(() => records.disconnect());
    document.querySelector<HTMLAnchorElement>('.to-b')!.click();
    await waitFor(() => expect(document.querySelector('.inc')).not.toBeNull());
    // A click starts the core on the page that arrived, and runs its effects.
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(log).toEqual(expect.arrayContaining(['effect 1', 'client'])));
    log.length = 0;
    document.querySelector<HTMLAnchorElement>('.to-c')!.click();
    await waitFor(() => expect(document.querySelector('.inc')).toBeNull());
    await pause();
    return log;
  }

  for (const startCore of [false, true]) {
    it(`runs its effect and $client cleanups when the next navigation leaves it${startCore ? ', after the core ran on the first page' : ''}`, async () => {
      const log = await leaveArrived(startCore);
      expect(log).toEqual(expect.arrayContaining(['effect cleanup', 'client cleanup']));
    });
  }
});

describe('several roots', () => {
  it('resumes two roots on one page when the second starts above the first', async () => {
    const counter = await import(file('counter.brm.ts'));
    const first = await renderParts(counter.default, { label: 'One' });
    const second = await renderParts(counter.default, { label: 'Two' }, { base: first.next() });
    show(
      `<div class="one">${first.html}</div><div class="two">${second.html}</div>${first.state}${second.state}`,
    );
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: async (id) => import(modules.get(id)!) });
    const one = document.querySelector('.one button')!;
    const two = document.querySelector('.two button')!;
    click(one);
    await waitFor(() => expect(document.querySelector('.one p')!.textContent).toBe('1 / 2'));
    expect(document.querySelector('.two p')!.textContent).toBe('0 / 0');
    click(two);
    click(two);
    await waitFor(() => expect(document.querySelector('.two p')!.textContent).toBe('2 / 4'));
    expect(document.querySelector('.one p')!.textContent).toBe('1 / 2');
  });
});

describe('pending through memos', () => {
  it('is pending while a memo that the memo reads loads', async () => {
    await resume('pendingChain', {});
    expect(text('.label')).toBe('Value 2');
    expect(document.querySelector('.pending')).toBeNull();
    click(document.querySelector('.next')!);
    await waitFor(() => expect(document.querySelector('.pending')).not.toBeNull());
    expect(text('.label')).toBe('Value 2');
    await waitFor(() => expect(text('.label')).toBe('Value 4'));
    expect(document.querySelector('.pending')).toBeNull();
  });
});

describe('$action', () => {
  it('renders the result of a form post to the page', async () => {
    const server = await import(file('signup.brm.ts'));
    const plain = await renderParts(server.default, {});
    const form = /<form[^>]*>/.exec(plain.html)![0];
    expect(form).toMatch(/action="\?__action=Signup_\w+%23signUp" method="post"/);
    expect(form).toMatch(/b-action="Signup_\w+#signUp" b-result="\d+:\d+"/);
    expect(plain.html).not.toContain('class="error"');
    // A page that renders for a post gets the result of the server function.
    const signUp = Object.values(server.rpc)[0];
    const posted = await renderParts(
      server.default,
      {},
      {
        actions: new Map([[signUp, { error: 'Enter an email address', email: '' }]]),
      },
    );
    expect(posted.html).toContain('<p class="error" b-b="1.0:0">Enter an email address</p>');
    expect(posted.html).toContain('Enter an email address');
  });

  it('sends the key of an idempotent form, and gives the form a new one after the answer', async () => {
    vi.resetModules();
    const server = await import(file('signup.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      urls.push(url);
      return runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init));
    });
    const { html, state } = await runtime.render(server.default, {});
    // The server puts a key in the URL of a form of a function that `idempotent` made.
    show(html.replace('__action=', '__key=first-key-0001&amp;__action=') + state);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    const form = document.querySelector<HTMLFormElement>('.signup')!;
    form.querySelector('input')!.value = 'nope';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => expect(text('.error')).toBe('Enter an email address'));
    expect(urls[0]).toMatch(/\?__key=first-key-0001$/);
    // The next post is one that the user means again, so it has a new key.
    await waitFor(() => expect(form.getAttribute('action')).not.toContain('first-key-0001'));
    expect(form.getAttribute('action')).toMatch(/__key=[\w-]{36}/);
    expect(form.getAttribute('action')).toContain('__action=');
  });

  it('sends the form with fetch and writes the result into the page', async () => {
    vi.resetModules();
    const server = await import(file('signup.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    let release: (() => void) | undefined;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      await new Promise<void>((done) => {
        release = done;
      });
      return runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init));
    });
    const { html, state } = await runtime.render(server.default, {});
    show(html + state);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });

    const form = document.querySelector<HTMLFormElement>('.signup')!;
    form.querySelector('input')!.value = 'nope';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => expect(document.querySelector('.pending')).not.toBeNull());
    release!();
    await waitFor(() => expect(text('.error')).toBe('Enter an email address'));
    expect(document.querySelector('.pending')).toBeNull();

    form.querySelector('input')!.value = 'ada@example.com';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => expect(document.querySelector('.pending')).not.toBeNull());
    release!();
    await waitFor(() => expect(text('.welcome')).toBe('Welcome ada@example.com'));
    expect(document.querySelector('.error')).toBeNull();
  });
});

describe('validation with $action', () => {
  it('shows the field errors of parseForm, then the result', async () => {
    vi.resetModules();
    const server = await import(file('validated.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
      runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init)),
    );
    const { html, state } = await runtime.render(server.default, {});
    show(html + state);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });

    const form = document.querySelector<HTMLFormElement>('.join')!;
    form.querySelector('input')!.value = 'nope';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => expect(text('.error')).toBe('Enter an email address'));

    form.querySelector('input')!.value = 'ada@example.com';
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => expect(text('.welcome')).toBe('Welcome ada@example.com'));
    expect(document.querySelector('.error')).toBeNull();
  });
});

describe('attributes with true and false', () => {
  it('renders and updates the words of attributes that say their state', async () => {
    await resume('ariaSwitch', {});
    const toggle = document.querySelector('.toggle')!;
    const menu = document.querySelector('.menu')!;
    const words = (): (string | null)[] => [
      toggle.getAttribute('aria-expanded'),
      menu.getAttribute('aria-hidden'),
      menu.getAttribute('draggable'),
      menu.getAttribute('spellcheck'),
      menu.getAttribute('translate'),
    ];
    expect(words()).toEqual(['false', 'true', 'false', 'false', 'no']);
    // An attribute without a value stays empty when a spread merges with it.
    expect(document.querySelector('.flag')!.getAttribute('data-ready')).toBe('');
    click(toggle);
    await waitFor(() => expect(words()).toEqual(['true', 'false', 'true', 'false', 'yes']));
  });
});

describe('writes that change nothing', () => {
  it('leaves the page alone when a list comes again with new objects of the same values', async () => {
    await resume('starList', {});
    const changed: Node[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        changed.push(record.target);
      }
    });
    observer.observe(document.querySelector('ul')!, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    // Each item reruns its updates, and each write finds the value already there.
    click(document.querySelector('.reload')!);
    click(document.querySelector('.star')!);
    await waitFor(() =>
      expect(texts('.mark').filter((mark) => mark === 'starred')).toHaveLength(1),
    );
    observer.disconnect();
    const rows = new Set(
      changed.map((node) => (node instanceof Element ? node : node.parentElement)!.closest('li')),
    );
    expect([...rows].map((row) => row?.title)).toEqual(['Item 5']);
  });
});

/** Presses a submit button of a form, as a browser does. */
function pressSubmit(form: HTMLFormElement, button: Element): void {
  const event = new Event('submit', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'submitter', { value: button });
  form.dispatchEvent(event);
}

/** Renders the order form, resumes it, and answers its posts with its server functions. */
async function showOrder(): Promise<HTMLFormElement> {
  vi.resetModules();
  const server = await import(file('orderForm.brm.ts'));
  const runtime = await import('../src/runtime/server.ts');
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
    runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init)),
  );
  const { html, state } = await runtime.render(server.default, {});
  show(html + state);
  vi.resetModules();
  const { start } = await import('../src/runtime/loader.ts');
  stop = start({ load: (id) => import(modules.get(id)!) });
  return document.querySelector<HTMLFormElement>('.order')!;
}

describe('createForm', () => {
  it('renders the fields with names, IDs and default values', async () => {
    const form = await showOrder();
    const email = form.querySelector<HTMLInputElement>('.email')!;
    expect(email.name).toBe('email');
    expect(form.querySelector('label')!.getAttribute('for')).toBe(email.id);
    expect(email.id).toBe(`${form.id}-email`);
    expect([...form.querySelectorAll<HTMLInputElement>('.item')].map((item) => item.name)).toEqual([
      'items[0].name',
    ]);
    const insert = form.querySelector<HTMLButtonElement>('.insert')!;
    expect(insert.name).toBe('__intent');
    expect(insert.hasAttribute('formnovalidate')).toBe(true);
    expect(JSON.parse(insert.value)).toEqual({ type: 'insert', name: 'items' });
    expect(form.querySelector('.default')!.getAttribute('tabindex')).toBe('-1');
  });

  it('shows the errors of each field, with the values that were posted', async () => {
    const form = await showOrder();
    form.querySelector<HTMLInputElement>('.email')!.value = 'nope';
    // happy-dom leaves empty values out of the body of a request, so each field has one.
    form.querySelector<HTMLInputElement>('.item')!.value = 'Tea';
    pressSubmit(form, form.querySelector('.save')!);
    await waitFor(() => expect(text('.email-error')).toBe('Enter an email address'));
    const email = form.querySelector<HTMLInputElement>('.email')!;
    expect(email.getAttribute('aria-invalid')).toBe('true');
    expect(email.getAttribute('aria-describedby')).toBe(`${email.id}-error`);
    expect(document.querySelector('.email-error')!.id).toBe(`${email.id}-error`);
    expect(document.querySelector('.email-error')!.getAttribute('role')).toBe('alert');
    expect(email.getAttribute('value')).toBe('nope');
  });

  it('applies intents on the server, and keeps what was typed', async () => {
    const form = await showOrder();
    form.querySelector<HTMLInputElement>('.email')!.value = 'ada@example.com';
    form.querySelector<HTMLInputElement>('.item')!.value = 'Tea';
    pressSubmit(form, form.querySelector('.insert')!);
    await waitFor(() => expect(form.querySelectorAll('.item')).toHaveLength(2));
    const itemInputs = () => [...form.querySelectorAll<HTMLInputElement>('.item')];
    expect(itemInputs().map((item) => [item.name, item.value])).toEqual([
      ['items[0].name', 'Tea'],
      ['items[1].name', ''],
    ]);
    // An intent shows no errors, for fields that the user has not filled yet.
    expect(document.querySelector('.item-error')).toBeNull();
    itemInputs()[1]!.value = 'Milk';
    pressSubmit(form, form.querySelectorAll('.remove')[0]!);
    await waitFor(() => expect(itemInputs().map((item) => item.value)).toEqual(['Milk']));
    expect(itemInputs()[0]!.name).toBe('items[0].name');
    expect(form.querySelector<HTMLInputElement>('.email')!.value).toBe('ada@example.com');
  });

  it('validates in the browser when the user leaves a field, then as the user types', async () => {
    const form = await showOrder();
    expect(form.getAttribute('b-on')).toMatch(/focusout=\S+ input=\S+/);
    const email = form.querySelector<HTMLInputElement>('.email')!;
    email.value = 'nope';
    // Typing in a field that the user has not left shows nothing yet.
    email.dispatchEvent(new Event('input', { bubbles: true }));
    email.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    await waitFor(() => expect(text('.email-error')).toBe('Enter an email address'));
    expect(email.getAttribute('aria-invalid')).toBe('true');
    // The item is not touched, so its error does not show.
    expect(document.querySelector('.item-error')).toBeNull();
    email.value = 'ada@example.com';
    email.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => expect(document.querySelector('.email-error')).toBeNull());
    expect(email.hasAttribute('aria-invalid')).toBe(false);
  });

  it('validates every field as the user types after a submit', async () => {
    const form = await showOrder();
    const email = form.querySelector<HTMLInputElement>('.email')!;
    email.value = 'nope';
    form.querySelector<HTMLInputElement>('.item')!.value = 'Tea';
    pressSubmit(form, form.querySelector('.save')!);
    await waitFor(() => expect(text('.email-error')).toBe('Enter an email address'));
    const item = form.querySelector<HTMLInputElement>('.item')!;
    item.value = '';
    item.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => expect(text('.item-error')).toBe('Name the item'));
    expect(text('.email-error')).toBe('Enter an email address');
  });

  it('applies the buttons of a list in the browser, without a post', async () => {
    const form = await showOrder();
    const posts = vi.fn<typeof fetch>(globalThis.fetch);
    vi.stubGlobal('fetch', posts);
    const insert = form.querySelector('.insert')!;
    expect(insert.getAttribute('b-on')).toMatch(/^click:prevent=/);
    const itemInputs = () => [...form.querySelectorAll<HTMLInputElement>('.item')];
    itemInputs()[0]!.value = 'Tea';
    const first = itemInputs()[0];
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    insert.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(itemInputs()).toHaveLength(2));
    // The first item keeps its element and what was typed in it.
    expect(itemInputs()[0]).toBe(first);
    expect(itemInputs().map((item) => [item.name, item.value])).toEqual([
      ['items[0].name', 'Tea'],
      ['items[1].name', ''],
    ]);
    itemInputs()[1]!.value = 'Milk';
    const second = itemInputs()[1];
    // The new item, which the browser rendered, has a button that works too.
    click(form.querySelectorAll('.remove')[0]!);
    await waitFor(() => expect(itemInputs()).toEqual([second]));
    expect(second!.name).toBe('items[0].name');
    expect(second!.value).toBe('Milk');
    expect(posts).not.toHaveBeenCalled();
  });

  it('shows the errors of the form, and resets the form after a save', async () => {
    const form = await showOrder();
    const email = form.querySelector<HTMLInputElement>('.email')!;
    email.value = 'taken@example.com';
    form.querySelector<HTMLInputElement>('.item')!.value = 'Tea';
    pressSubmit(form, form.querySelector('.save')!);
    await waitFor(() => expect(text('.form-error')).toBe('That email has an order already'));
    email.value = 'ada@example.com';
    pressSubmit(form, form.querySelector('.save')!);
    await waitFor(() => expect(text('.saved')).toBe('Saved'));
    await waitFor(() => expect(document.querySelector('.form-error')).toBeNull());
    await waitFor(() => expect(email.value).toBe(''));
    expect(form.querySelector<HTMLInputElement>('.item')!.value).toBe('');
  });
});

describe('bindings', () => {
  it('writes the parent signal from a bound prop, and the copy of an unbound one', async () => {
    await resume('bindParent', {});
    const state = (): string[] => [text('.parent'), text('.child.bound'), text('.child.own')];
    expect(state()).toEqual(['closed', 'bound: closed', 'own: closed']);
    // The bound child writes the parent's signal, which the other child gets as a prop.
    click(document.querySelector('.child.bound')!);
    await waitFor(() => expect(state()).toEqual(['open', 'bound: open', 'own: open']));
    // The other child writes its own copy.
    click(document.querySelector('.child.own')!);
    await waitFor(() => expect(state()).toEqual(['open', 'bound: open', 'own: closed']));
    // A new value from the parent replaces the copy.
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(state()).toEqual(['closed', 'bound: closed', 'own: closed']));
    // A child that binds the prop that its parent bound writes through both.
    click(document.querySelector('.child.deep')!);
    await waitFor(() => expect(state()).toEqual(['open', 'bound: open', 'own: open']));
    expect(text('.child.deep')).toBe('deep: open');
    // A child that the browser renders binds too.
    click(document.querySelector('.more')!);
    await waitFor(() => expect(text('.child.later')).toBe('later: open'));
    click(document.querySelector('.child.later')!);
    await waitFor(() => expect(state()).toEqual(['closed', 'bound: closed', 'own: closed']));
  });
});

describe('calls of functions of other components', () => {
  it('runs them in the order that they were made, also when the code of the first is slower', async () => {
    // The calls come while the code of the page loads.
    await resume('orderedCalls', {}, { all: 80 });
    click(document.querySelector('.both')!);
    await waitFor(() => expect(text('.log')).toBe('ab'));
  });
});

describe('controlled props', () => {
  it('tells a prop that the caller passed from a missing one, and a bound one from a copy', async () => {
    await resume('controlledParent', {});
    const part = (label: string): string => text(`.part.${label}`);
    // A missing prop leaves the part its own state.
    click(document.querySelector('.part.free')!);
    await waitFor(() => expect(part('free')).toBe('free: open'));
    // The parent's onChange loads its own code, so it can run after the part has updated.
    await waitFor(() => expect(text('.seen')).toBe('free true'));
    // A passed prop that is not bound: the part only reports, and shows what the caller keeps.
    click(document.querySelector('.part.held')!);
    await waitFor(() => expect(text('.seen')).toBe('held true'));
    expect(part('held')).toBe('held: closed');
    click(document.querySelector('.hold')!);
    await waitFor(() => expect(part('held')).toBe('held: open'));
    // A bound prop writes the caller's signal.
    click(document.querySelector('.part.bound')!);
    await waitFor(() => expect(text('.values')).toBe('true true'));
    expect(part('bound')).toBe('bound: open');
    // A prop passed as undefined is still passed.
    click(document.querySelector('.part.none')!);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(part('none')).toBe('none: closed');
    // Parts that the browser renders know it too.
    click(document.querySelector('.more')!);
    await waitFor(() => expect(part('later')).toBe('later: open'));
    expect(part('later-free')).toBe('later-free: open');
    click(document.querySelector('.part.later-free')!);
    await waitFor(() => expect(part('later-free')).toBe('later-free: closed'));
  });
});

describe('view transitions', () => {
  it('runs a handler of transition inside a view transition, which waits for its updates', async () => {
    const seen: { types?: string[]; html: string }[] = [];
    type Options = (() => unknown) | { update: () => unknown; types: string[] };
    const start = vi.fn<(options: Options) => unknown>((options) => {
      const update = typeof options === 'function' ? options : options.update;
      const types = typeof options === 'function' ? undefined : options.types;
      const done = Promise.resolve()
        .then(update)
        .then(() => {
          seen.push({ types, html: document.querySelector('.panel')?.outerHTML ?? '' });
        });
      return { updateCallbackDone: done, finished: done, ready: done, skipTransition() {} };
    });
    // A browser with types of transitions has them on the prototype.
    vi.stubGlobal('ViewTransition', { prototype: { types: undefined } });
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    Object.assign(document, { startViewTransition: start });
    onTestFinished(() => {
      vi.unstubAllGlobals();
      delete (document as { startViewTransition?: unknown }).startViewTransition;
    });
    await resume('viewTransition', {});
    const link = document.querySelector('.toggle')!;
    expect(link.getAttribute('b-on')).toMatch(/^click:prevent=/);
    click(link);
    // The update code loads inside the transition, and the new state is there when it ends.
    await waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toEqual({ types: ['panel'], html: '<div class="panel">Panel</div>' });
    click(link);
    await waitFor(() => expect(seen).toHaveLength(2));
    expect(seen[1]!.html).toBe('');
  });

  it('runs the handler as it is with reduced motion', async () => {
    const start = vi.fn<() => void>();
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    Object.assign(document, { startViewTransition: start });
    onTestFinished(() => {
      vi.unstubAllGlobals();
      delete (document as { startViewTransition?: unknown }).startViewTransition;
    });
    await resume('viewTransition', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.panel')).not.toBeNull());
    expect(start).not.toHaveBeenCalled();
  });
});

describe('long lists', () => {
  it('moves only the items that change places', async () => {
    await resume('swapList', {});
    const moved: Node[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        moved.push(...record.removedNodes);
      }
    });
    observer.observe(document.querySelector('ul')!, { childList: true });
    click(document.querySelector('.swap')!);
    await waitFor(() =>
      expect([...document.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
        'Row 1',
        'Row 5',
        'Row 3',
        'Row 4',
        'Row 2',
        'Row 6',
      ]),
    );
    observer.disconnect();
    expect(moved.filter((node) => node.nodeType === 1)).toHaveLength(2);
  });

  it('updates the items that the client added after the first of them is gone', async () => {
    await resume('swapList', {});
    click(document.querySelector('.add')!);
    await waitFor(() => expect(document.querySelectorAll('li')).toHaveLength(9));
    // Row 7 is the first node of the insert of rows 7 to 9.
    click(document.querySelector('.drop')!);
    await waitFor(() => expect(document.querySelectorAll('li')).toHaveLength(8));
    click(document.querySelector('.rename')!);
    await waitFor(() => expect(text('li:nth-child(8)')).toBe('Row 9!'));
    expect(text('li:nth-child(7)')).toBe('Row 8!');
  });

  it('updates the items that the client added', async () => {
    await resume('swapList', {});
    click(document.querySelector('.add')!);
    await waitFor(() => expect(document.querySelectorAll('li')).toHaveLength(9));
    click(document.querySelector('li:nth-child(8) a')!);
    await waitFor(() => expect(document.querySelector('li:nth-child(8)')!.className).toBe('on'));
  });
});

describe('values of fields', () => {
  it('keeps what the user checked while the value stays, and writes a value that changes', async () => {
    await resume('fieldKeeps', {});
    const box = document.querySelector<HTMLInputElement>('.box')!;
    const runs = (count: string) => waitFor(() => expect(text('.runs')).toBe(count));
    // The first update writes the value, as a form's reply does before the user checks a box.
    click(document.querySelector('.rerun')!);
    await runs('1');
    box.checked = true;
    click(document.querySelector('.rerun')!);
    await runs('2');
    expect(box.checked).toBe(true);
    // The value changes to true, then to false, and the box follows it.
    click(document.querySelector('.post')!);
    await waitFor(() => expect(box.checked).toBe(true));
    box.checked = false;
    click(document.querySelector('.post')!);
    await waitFor(() => expect(box.checked).toBe(false));
    click(document.querySelector('.post')!);
    await waitFor(() => expect(box.checked).toBe(true));
  });
});

describe('the serial entry', () => {
  it('sends a value of the app in the page state, and makes it again in the browser', async () => {
    // The copy that the compiled components import, as an app's components import its entry.
    const entry = (await import(file('money.ts'))) as SerialEntry;
    useSerialEntry(entry);
    await resume('serialMoney', {}, {}, entry);
    expect(document.querySelector('script[b-state]')!.textContent).toContain('$b.u("test/money"');
    expect(text('.price')).toBe('5.00 EUR');
    // The handler calls a method of the value, so the browser made a Money again.
    click(document.querySelector('.more')!);
    await waitFor(() => expect(text('.price')).toBe('6.00 EUR'));
  });
});

describe('bindings with a setter', () => {
  it('calls the setter in place of writing, and the child shows what the parent keeps', async () => {
    await resume('bindSetter', {});
    const state = (): string[] => [text('.parent'), text('.child.guarded')];
    click(document.querySelector('.child.guarded')!);
    await waitFor(() => expect(state()).toEqual(['open', 'guarded: open']));
    // The setter refuses the value, so the child keeps the parent's.
    click(document.querySelector('.lock')!);
    click(document.querySelector('.child.guarded')!);
    await new Promise((done) => setTimeout(done, 50));
    expect(state()).toEqual(['open', 'guarded: open']);
    // An element calls the setter with its value.
    const field = document.querySelector<HTMLInputElement>('.name')!;
    expect(field.getAttribute('b-on')).toMatch(/^input=\$set:/);
    field.value = 'ada';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => expect(text('.name-out')).toBe('ADA'));
    expect(field.value).toBe('ADA');
    // A child that the browser renders calls the setter too.
    click(document.querySelector('.more')!);
    await waitFor(() => expect(text('.child.later')).toBe('later: open'));
    click(document.querySelector('.lock')!);
    click(document.querySelector('.child.later')!);
    await waitFor(() => expect(state()).toEqual(['closed', 'guarded: closed']));
  });
});

describe('bound props read their writes', () => {
  it('reads the value that the setter kept in the same turn', async () => {
    await resume('bindReadYourWrites', {});
    click(document.querySelector('.write')!);
    await waitFor(() => expect(text('.parent')).toBe('2'));
    // The child read its prop right after the write, before the parent drew.
    expect(text('.seen')).toBe('2');
    expect(text('.child-value')).toBe('2');
  });
});

describe('bindings through spreads', () => {
  it('binds an element from a rest prop', async () => {
    await resume('bindSpread', {});
    const field = document.querySelector<HTMLInputElement>('.field.text')!;
    expect(field.getAttribute('b-on')).toMatch(/^input=\$bind#0\.\d+@\d+$/);
    field.value = 'hi';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => expect(text('.out')).toBe('hi|false'));
    const box = document.querySelector<HTMLInputElement>('.field.box')!;
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => expect(text('.out')).toBe('hi|true'));
    // A setter passes through the spread too.
    const upper = document.querySelector<HTMLInputElement>('.field.upper')!;
    expect(upper.getAttribute('b-on')).toMatch(/^input=\$set:/);
    upper.value = 'ada';
    upper.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => expect(text('.upper-out')).toBe('ADA'));
  });
});

describe('spreads on components', () => {
  it('updates the props of a spread, and passes a binding on', async () => {
    await resume('spreadProps', {});
    // A binding passes through the rest of a component to its child.
    click(document.querySelector('.child.passed')!);
    await waitFor(() => expect(text('.parent')).toBe('open'));
    expect(text('.child.passed')).toBe('passed: open');
    expect(text('.child.first')).toBe('first: open');
    // A spread that changes updates the props, and a later prop wins over it.
    click(document.querySelector('.relabel')!);
    await waitFor(() => expect(text('.child.second')).toBe('second: open'));
  });
});

describe('a spread onto a component that the server rendered', () => {
  it('drops a name that the server spread when the spread no longer has it', async () => {
    await resume('spreadDrop', {});
    expect(text('.drop-out')).toBe('0|undefined|7');
    click(document.querySelector('.drop-b')!);
    await waitFor(() => expect(text('.drop-out')).toBe('undefined|1|7'));
    click(document.querySelector('.drop-none')!);
    await waitFor(() => expect(text('.drop-out')).toBe('undefined|undefined|7'));
  });

  it('drops it for a dynamic tag that names a component', async () => {
    await resume('spreadDropTag', {});
    expect(text('.drop-out')).toBe('0|undefined|7');
    click(document.querySelector('.drop-b')!);
    await waitFor(() => expect(text('.drop-out')).toBe('undefined|1|7'));
    click(document.querySelector('.drop-none')!);
    await waitFor(() => expect(text('.drop-out')).toBe('undefined|undefined|7'));
  });

  it('lets a later spread win over a prop, and brings the prop back when the spread drops it', async () => {
    await resume('spreadDropBetween', {});
    expect(text('.drop-out')).toBe('0|2|7');
    click(document.querySelector('.drop-second')!);
    // The prop between the spreads comes back, as on the server.
    await waitFor(() => expect(text('.drop-out')).toBe('0|5|7'));
    // The first spread is before the prop, which wins over it.
    click(document.querySelector('.drop-first')!);
    await waitFor(() => expect(text('.drop-out')).toBe('undefined|5|7'));
    click(document.querySelector('.own')!);
    await waitFor(() => expect(text('.drop-out')).toBe('undefined|6|7'));
  });

  it('sends no names for a dynamic tag that changes, which renders again', async () => {
    const server = await import(file('spreadDropTagSignal.brm.ts'));
    const { state } = await renderParts(server.default, {});
    expect(state).not.toContain('y:{');
  });

  it('keeps a name that a later spread without browser code provides', async () => {
    await resume('spreadDropFixed', {});
    expect(text('.drop-out')).toBe('9|1|7');
    click(document.querySelector('.drop-none')!);
    // `extra` drops `a` and `b`. The fixed spread, after it, still has `a`.
    await waitFor(() => expect(text('.drop-out')).toBe('9|undefined|7'));
  });

  it('leaves the names of a spread without browser code out of the page state', async () => {
    const server = await import(file('spreadDropFixed.brm.ts'));
    const { state } = await renderParts(server.default, {});
    expect(state).not.toContain('secretKey');
    // The names of the spread that changes, apart from the one that the fixed spread wins.
    expect(state).toContain('y:{1:["b"]}');
  });

  it('keeps a name that another spread of the component still has', async () => {
    await resume('spreadDropTwice', {});
    expect(text('.drop-out')).toBe('0|2|7');
    click(document.querySelector('.drop-second')!);
    // The first spread still has `b`, so it stays.
    await waitFor(() => expect(text('.drop-out')).toBe('0|1|7'));
    click(document.querySelector('.drop-first')!);
    await waitFor(() => expect(text('.drop-out')).toBe('undefined|undefined|7'));
  });
});

describe('refs of dynamic tags', () => {
  it('writes the element that a dynamic tag renders, from the server and from the browser', async () => {
    await resume('refDynamic', {});
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('SECTION:none'));
    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelector('.second')).not.toBeNull());
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('SECTION:ARTICLE'));
  });
});

describe('refs forwarded through components', () => {
  it('writes the element of a component into the signal of the caller', async () => {
    await resume('refForward', {});
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('BUTTON:Relayed:none:undefined'));
    // A handler of the caller focuses the forwarded element.
    click(document.querySelector('.focus')!);
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('.inner')));
    // A `$client` of the caller reads it.
    await waitFor(() => expect(text('.loaded')).toBe('BUTTON'));
  });

  it('writes an element that the browser renders later, and keeps it once it is gone, as a plain ref does', async () => {
    await resume('refForward', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelectorAll('.inner').length).toBe(3));
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('BUTTON:Relayed:BUTTON:true'));
    click(document.querySelector('.hide')!);
    await waitFor(() => expect(document.querySelectorAll('.inner').length).toBe(2));
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('BUTTON:Relayed:BUTTON:false'));
  });

  it('writes the element of a dynamic tag that names a component, and of one that names an element', async () => {
    await resume('refForwardDynamic', {});
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('BUTTON'));
    click(document.querySelector('.swap')!);
    await waitFor(() => expect(document.querySelector('section')).not.toBeNull());
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('SECTION'));
  });

  it('a forwarded ref reaches a component that spreads its props', async () => {
    await resume('refForwardSpread', {});
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('BUTTON'));
  });

  // A component that leaves `ref` in its rest props gives the element to the signal that the
  // parent bound.
  it('a ref left in the rest props reaches the element that spreads them', async () => {
    await resume('restRefPage', {});
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('BUTTON'));
  });

  it('a ref left in the rest props reaches the element of a spread through a cast', async () => {
    await resume('restRefCastPage', {});
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('BUTTON'));
  });

  it('a ref left in the rest props reaches the element of a spread in a block that the browser renders', async () => {
    await resume('restRefBlockPage', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelector('.inner')).not.toBeNull());
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('BUTTON:one'));
    click(document.querySelector('.retitle')!);
    await waitFor(() =>
      expect(document.querySelector('.inner')!.getAttribute('title')).toBe('two'),
    );
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('BUTTON:two'));
    expect(document.querySelector('.inner')!.hasAttribute('ref')).toBe(false);
  });

  describe('a conditional spread of the rest props', () => {
    it('gives the ref when the condition starts true, and clears it as it flips', async () => {
      await resume('conditionalRestPage', {});
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('BUTTON:one'));
      click(document.querySelector('.flip')!);
      await waitFor(() =>
        expect(document.querySelector('.inner')!.hasAttribute('title')).toBe(false),
      );
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('none'));
      click(document.querySelector('.flip')!);
      await waitFor(() =>
        expect(document.querySelector('.inner')!.getAttribute('title')).toBe('one'),
      );
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('BUTTON:one'));
      expect(document.querySelector('.inner')!.hasAttribute('ref')).toBe(false);
    });

    it('leaves the ref undefined when the condition starts false, and gives it as it flips', async () => {
      await resume('conditionalRestOffPage', {});
      expect(document.querySelector('.inner')!.hasAttribute('title')).toBe(false);
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('none'));
      click(document.querySelector('.flip')!);
      await waitFor(() =>
        expect(document.querySelector('.inner')!.getAttribute('title')).toBe('one'),
      );
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('BUTTON:one'));
    });

    it('does the same for an element in a block that the browser renders', async () => {
      await resume('conditionalRestBlockPage', {});
      click(document.querySelector('.show')!);
      await waitFor(() => expect(document.querySelector('.inner')).not.toBeNull());
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('BUTTON:one'));
      click(document.querySelector('.flip')!);
      await waitFor(() =>
        expect(document.querySelector('.inner')!.hasAttribute('title')).toBe(false),
      );
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('none'));
      click(document.querySelector('.flip')!);
      await waitFor(() =>
        expect(document.querySelector('.inner')!.getAttribute('title')).toBe('one'),
      );
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('BUTTON:one'));
    });
  });

  describe('a conditional spread of the rest props, with setters and dynamic tags', () => {
    it('calls a setter ref with undefined when the branch turns off, and with the element when it turns on', async () => {
      await resume('conditionalRestSetterPage', {});
      await waitFor(() => expect(text('.calls')).toBe('BUTTON;'));
      click(document.querySelector('.flip')!);
      await waitFor(() => expect(text('.calls')).toBe('BUTTON;none;'));
      click(document.querySelector('.flip')!);
      await waitFor(() => expect(text('.calls')).toBe('BUTTON;none;BUTTON;'));
      await new Promise((done) => setTimeout(done, 100));
      expect(text('.calls')).toBe('BUTTON;none;BUTTON;');
    });

    it('gives and clears the ref of a dynamic tag as the condition flips', async () => {
      await resume('conditionalRestTagPage', {});
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('BUTTON:one'));
      click(document.querySelector('.flip')!);
      await waitFor(() =>
        expect(document.querySelector('.inner')!.hasAttribute('title')).toBe(false),
      );
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('none'));
      click(document.querySelector('.flip')!);
      await waitFor(() =>
        expect(document.querySelector('.inner')!.getAttribute('title')).toBe('one'),
      );
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('BUTTON:one'));
    });
  });

  it('keeps the ref of the rest props when the rest changes after the first render', async () => {
    await resume('restRefChangePage', {});
    click(document.querySelector('.retitle')!);
    await waitFor(() =>
      expect(document.querySelector('.inner')!.getAttribute('title')).toBe('two'),
    );
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.seen')).toBe('BUTTON:two'));
    expect(document.querySelector('.inner')!.hasAttribute('ref')).toBe(false);
  });

  describe('a ref bound with a setter', () => {
    it('a ref bound with a setter calls it with the element of a named ref prop, on resume and in a block', async () => {
      await resume('setterRefPage', {});
      // The setter runs once on resume, with the button that the server rendered.
      await waitFor(() => expect(text('.calls')).toBe('BUTTON;'));
      click(document.querySelector('.show')!);
      await waitFor(() => expect(text('.calls')).toBe('BUTTON;BUTTON;'));
      await new Promise((done) => setTimeout(done, 100));
      expect(text('.calls')).toBe('BUTTON;BUTTON;');
    });

    it('a ref bound with a setter calls it on resume through a relay of two levels', async () => {
      await resume('setterRefRelayPage', {});
      await waitFor(() => expect(text('.calls')).toBe('BUTTON;'));
      await new Promise((done) => setTimeout(done, 100));
      expect(text('.calls')).toBe('BUTTON;');
    });

    it('a ref bound with a setter calls it on resume through a relay of three levels', async () => {
      await resume('setterRefRelay3Page', {});
      await waitFor(() => expect(text('.calls')).toBe('BUTTON;'));
    });

    it('a ref bound with a setter calls it through rest props spread on an element', async () => {
      await resume('setterRefRestPage', {});
      // Called once on resume with the button that the server rendered, and once for a block.
      await waitFor(() => expect(text('.calls')).toBe('BUTTON;'));
      click(document.querySelector('.show')!);
      await waitFor(() => expect(text('.calls')).toBe('BUTTON;BUTTON;'));
      await new Promise((done) => setTimeout(done, 100));
      expect(text('.calls')).toBe('BUTTON;BUTTON;');
      expect(document.querySelector('.inner')!.hasAttribute('ref')).toBe(false);
    });

    it('does not call the setter again when the spread updates', async () => {
      await resume('setterRefChangePage', {});
      click(document.querySelector('.retitle')!);
      await waitFor(() => expect(text('.calls')).toBe('A:BUTTON;'));
      click(document.querySelector('.retitle')!);
      await waitFor(() =>
        expect(document.querySelector('.inner')!.getAttribute('title')).toBe('onexx'),
      );
      await new Promise((done) => setTimeout(done, 100));
      expect(text('.calls')).toBe('A:BUTTON;');
    });

    it('calls the setter with the new element when a block closes and opens again', async () => {
      await resume('setterRefReopenPage', {});
      click(document.querySelector('.toggle')!);
      await waitFor(() => expect(text('.calls')).toBe('in;'));
      click(document.querySelector('.toggle')!);
      await waitFor(() => expect(document.querySelector('.inner')).toBeNull());
      click(document.querySelector('.toggle')!);
      await waitFor(() => expect(text('.calls')).toBe('in;in;'));
    });
  });

  // The pattern of the parts that take `as`: the rest props, with `ref`, spread onto a dynamic tag.
  describe('a dynamic tag that spreads the rest props', () => {
    it('a ref left in the rest props reaches a dynamic tag that spreads the rest', async () => {
      await resume('restRefTagPage', {});
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('BUTTON'));
    });

    it('a ref left in the rest props reaches a dynamic tag in a block that the browser renders', async () => {
      await resume('restRefTagPageBlock', {});
      click(document.querySelector('.show')!);
      await waitFor(() => expect(document.querySelector('.inner')).not.toBeNull());
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('BUTTON'));
      expect(document.querySelector('.inner')!.hasAttribute('ref')).toBe(false);
    });

    it('gives the new element when as changes between two elements', async () => {
      await resume('restRefTagPageSwap', {});
      click(document.querySelector('.swap')!);
      await waitFor(() => expect(document.querySelector('section.inner')).not.toBeNull());
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('SECTION'));
    });

    // A component in `as` gets `ref` as a prop and forwards its own element. The dynamic tag
    // must not also forward its own, so the signal never holds another element.
    it('gives the element of a component in as, and of an element after as changes', async () => {
      await resume('restRefTagPageComponent', {});
      const read = async () => {
        click(document.querySelector('.read')!);
        await new Promise((done) => setTimeout(done, 100));
        return text('.seen');
      };
      // A component that drops `ref` leaves the signal empty. The first click also loads the page
      // code, which can take longer than the fixed wait of read() on a cold run.
      click(document.querySelector('.read')!);
      await waitFor(() => expect(text('.seen')).toBe('none'));
      click(document.querySelector('.article')!);
      await waitFor(() => expect(document.querySelector('article.inner')).not.toBeNull());
      expect(await read()).toBe('ARTICLE');
      expect(document.querySelectorAll('.inner')).toHaveLength(1);
      click(document.querySelector('.section')!);
      await waitFor(() => expect(document.querySelector('section.inner')).not.toBeNull());
      expect(await read()).toBe('SECTION');
      click(document.querySelector('.article')!);
      await waitFor(() => expect(document.querySelector('article.inner')).not.toBeNull());
      expect(await read()).toBe('ARTICLE');
      expect(document.querySelectorAll('.inner')).toHaveLength(1);
    });

    it('leaves the element out of the page state', async () => {
      const server = await import(file('restRefTagPage.brm.ts'));
      const { html, state } = await renderParts(server.default, {});
      expect(html).toContain('class="inner"');
      expect(state).not.toMatch(/HTMLElement|\[object /);
    });
  });

  it('leaves the element out of the page state', async () => {
    const server = await import(file('refForward.brm.ts'));
    const { html, state } = await renderParts(server.default, {});
    expect(html).toContain('class="inner"');
    expect(state).not.toMatch(/HTMLElement|\[object /);
  });
});

describe('fields in spreads', () => {
  it('keeps what the user typed when the spread updates for another attribute', async () => {
    await resume('spreadField', {});
    const field = document.querySelector<HTMLInputElement>('.field')!;
    // The user types before the code of the field loads, so no handler writes the value.
    field.value = 'typed';
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(field.getAttribute('data-count')).toBe('1'));
    expect(field.value).toBe('typed');
  });
});

describe('contexts that change', () => {
  it('updates a component that reads a context and provides it again, and the readers below it', async () => {
    await resume('tplContextPage', {});
    const read = () => [
      ...['direct', 'child', 'script-direct', 'script-child'].map((label) =>
        text(`.reader.${label}`),
      ),
      text('.relay'),
      text('.reader.relayed'),
    ];
    expect(read()).toEqual(['1', '1', '1', '1', '1', '11']);
    click(document.querySelector('.bump')!);
    click(document.querySelector('.script-bump')!);
    // The relay reads the new value from above, and its children read its new value.
    await waitFor(() => expect(read()).toEqual(['2', '2', '2', '2', '2', '12']));
  });

  it('updates a context that the script of a template provides, in markup that the browser renders', async () => {
    await resume('tplContextPage', {});
    click(document.querySelector('.show')!);
    const later = () =>
      [...document.querySelectorAll('.later .reader')].map((element) => element.textContent);
    await waitFor(() => expect(later()).toEqual(['1', '1']));
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(later()).toEqual(['2', '2']));
  });
});

describe('rest props', () => {
  it('keeps the attributes of a rest that does not change when a spread next to it does', async () => {
    await resume('mixedSpreadParent', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelector('.mixed')).not.toBeNull());
    click(document.querySelector('.add')!);
    await waitFor(() =>
      expect(document.querySelector('.mixed')!.getAttribute('data-count')).toBe('1'),
    );
    expect(document.querySelector('.mixed')!.getAttribute('title')).toBe('Kept');
    expect(document.querySelector('[data-own]')!.className).toBe('count-1 mixed');
  });

  it('leaves out of a rest the props that another $props() call names', async () => {
    await resume('twoPropsParent', {});
    const button = document.querySelector('.two-props')!;
    expect(button.getAttribute('title')).toBe('Open the menu');
    expect(button.hasAttribute('open')).toBe(false);
    expect(button.hasAttribute('label')).toBe(false);
    click(button);
    await waitFor(() => expect(text('.two-props')).toBe('Menu false'));
    expect(button.hasAttribute('open')).toBe(false);
  });

  it('updates a spread of a rest prop when the parent passes a new value', async () => {
    await resume('restOuter', {});
    expect(document.querySelector('.dyn')!.getAttribute('title')).toBe('no');
    click(document.querySelector('.flip')!);
    await waitFor(() =>
      expect(document.querySelector('.plain')!.getAttribute('title')).toBe('yes'),
    );
    expect(document.querySelector('.dyn')!.getAttribute('title')).toBe('yes');
  });
});

describe('markup that streams in after a write', () => {
  it('updates a dynamic tag and a rest prop that stream in, and keeps the attributes of two spreads', async () => {
    const server = await import(file('lateTag.brm.ts'));
    const { html, state, pending } = await renderParts(server.default, {});
    show(html + state);
    await startLoader();
    click(document.querySelector('.count')!);
    await waitFor(() =>
      expect(document.querySelector('.both')!.getAttribute('title')).toBe('clicks 1'),
    );
    // The other spread keeps its attribute when one of them updates.
    expect(document.querySelector('.both')!.getAttribute('data-clicks')).toBe('1');
    server.release('section');
    // The element as it streams in, before the update of its scope runs.
    let late: Element | null = null;
    for await (const chunk of pending) {
      appendChunk(chunk);
      late ??= document.querySelector('.late');
      // The user checks the box before the update of its scope runs.
      const box = document.querySelector<HTMLInputElement>('.late-box');
      if (box && !box.dataset.clicked) {
        box.dataset.clicked = 'yes';
        box.click();
      }
    }
    late = late!;
    expect(late.localName).toBe('section');
    // The update of the streamed scope writes the new value into the element that is there.
    await waitFor(() => expect(text('.late')).toBe('1'));
    expect(late.isConnected).toBe(true);
    await waitFor(() => expect(document.querySelector('.plain')!.getAttribute('title')).toBe('1'));
    expect(document.querySelector('.plain')!.className).toBe('plain');
    // The update writes what the server rendered, so the box that the user checked stays checked.
    expect(document.querySelector<HTMLInputElement>('.late-box')!.checked).toBe(true);
  });
});

describe('templates that stream in after a write', () => {
  it('renders the template of a list that streams in, once its code loads', async () => {
    const server = await import(file('lateTemplate.brm.ts'));
    const { html, state, pending } = await renderParts(server.default, {});
    show(html + state);
    // The code of the page loads late, so the markup streams in before it.
    await startLoader({ all: 30 });
    click(document.querySelector('.count')!);
    await waitFor(() => expect(text('.count')).toBe('1'));
    server.release('apple,pear');
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    const names = () =>
      [...document.querySelectorAll('.late-list strong')].map((item) => item.textContent);
    expect(names()).toEqual(['apple', 'pear']);
    // The updates of the scopes that streamed in run with the code of the template.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(names()).toEqual(['apple', 'pear']);
    click(document.querySelector('.flip')!);
    await waitFor(() => expect(names()).toEqual(['pear', 'apple']));
  });
});

describe('bindings of elements', () => {
  it('writes a signal from the value of an input, a box and a select', async () => {
    await resume('bindInputs', {});
    const field = document.querySelector<HTMLInputElement>('.text')!;
    expect(field.getAttribute('b-on')).toMatch(/^input=\$bind#0\.\d+ input=/);
    expect(document.querySelector('.box')!.getAttribute('b-on')).toMatch(/^change=\$bind#0\.\d+$/);
    field.value = 'hi';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    // The handler of the element runs after the binding, so it reads the new value.
    await waitFor(() => expect(text('.out')).toBe('hi|false|b|hi'));
    const box = document.querySelector<HTMLInputElement>('.box')!;
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    const pick = document.querySelector<HTMLSelectElement>('.pick')!;
    pick.value = 'a';
    pick.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => expect(text('.out')).toBe('hi|true|a|hi'));
    // An input in an item writes the signal of the component, a scope up.
    const inner = document.querySelector<HTMLInputElement>('.inner')!;
    expect(inner.getAttribute('b-on')).toMatch(/^input=\$bind#1\.\d+$/);
    inner.value = 'deep';
    inner.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => expect(text('.out')).toBe('deep|true|a|hi'));
    expect(field.value).toBe('deep');
  });
});

describe('refresh', () => {
  it('loads again the memos that call a server function that another one refreshed', async () => {
    vi.resetModules();
    const server = await import(file('refreshList.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
      runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init)),
    );
    const { html, state, pending } = await runtime.render(server.default, {});
    show(html + state);
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    expect(items()).toEqual(['Ada']);
    click(document.querySelector('.add')!);
    await waitFor(() => expect(items()).toEqual(['Ada', 'Grace']));
  });

  it('lists the memos to load again in the client entry', () => {
    const { client } = compile(readFileSync(join(input, 'refreshList.brm'), 'utf8'), {
      filename: 'refreshList.brm',
    });
    expect(client).toMatch(
      /export const refresh = \{ "RefreshList_\w+#list": \[\[1, "m\d+"\]\] \};/,
    );
  });
});

describe('server functions of the module script', () => {
  it('calls them from client parts', async () => {
    vi.resetModules();
    const server = await import(file('moduleServer.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
      runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init)),
    );
    const { html, state } = await runtime.render(server.default, {});
    show(html + state);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    click(document.querySelector('.one')!);
    await waitFor(() => expect(text('.count')).toBe('1'));
    click(document.querySelector('.two')!);
    await waitFor(() => expect(text('.count')).toBe('2'));
  });
});

describe('hot updates of markup', () => {
  it('keeps the values of signals by name when the page renders again', async () => {
    await resume('counter', {});
    click(document.querySelector('button')!);
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('p')).toBe('2 / 4'));
    const { plan } = compile(readFileSync(join(input, 'counter.brm'), 'utf8'), {
      filename: 'counter.brm',
    });
    const id = plan.id;
    const names = Object.fromEntries(
      [...plan.scopes.values()].map((layout) => [
        layout.scope.id,
        layout.slots.map((slot) => slot.name),
      ]),
    );
    // As hot.ts does: the core keeps the values, then the page renders again.
    const core = await import('../src/runtime/client.ts');
    core.remount([{ id, before: names, after: names, signals: ['count'] }]);
    // As the client router does: the core forgets the old page, and reads the new one.
    core.leavePage();
    const server = await import(file('counter.brm.ts'));
    const { html, state } = await renderParts(server.default, {});
    show(html + state);
    core.init({ load: (name: string) => import(modules.get(name)!) } as never);
    await waitFor(() => expect(text('p')).toBe('2 / 4'));
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('p')).toBe('3 / 6'));
  });
});

describe('$optimistic', () => {
  it('shows a guess while a form posts, and goes back to the source after', async () => {
    vi.resetModules();
    const server = await import(file('optimistic.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    let release: (() => void) | undefined;
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      // Posts of the form wait, and loads of the list answer at once.
      if (url.includes('sign')) {
        await new Promise<void>((done) => {
          release = done;
        });
      }
      return runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init));
    });
    const { html, state, pending } = await runtime.render(server.default, {});
    show(html + state);
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    expect(items()).toEqual(['Ada']);

    const form = document.querySelector<HTMLFormElement>('.sign')!;
    const post = (name: string): void => {
      form.querySelector('input')!.value = name;
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    };
    post('Grace');
    await waitFor(() => expect(items()).toEqual(['Ada', 'Grace']));
    release!();
    // The refreshed list replaces the guess, with the same names.
    await new Promise((done) => setTimeout(done, 50));
    expect(items()).toEqual(['Ada', 'Grace']);

    // A post that fails puts the list back.
    post('nobody');
    await waitFor(() => expect(items()).toEqual(['Ada', 'Grace', 'nobody']));
    release!();
    await waitFor(() => expect(items()).toEqual(['Ada', 'Grace']));
  });
});

/**
 * Resumes a page whose child reads a promise that its parent passes, and
 * loads the next one. The new promise settles after 50 ms, so the pending
 * state can come and go between two polls of `waitFor`. An observer records
 * it when it shows. Returns the name that showed while it was pending, and
 * whether it still shows at the end.
 */
async function loadNextUser(
  name: string,
): Promise<{ whilePending?: string; pendingAfter: boolean }> {
  const server = await import(file(`${name}.brm.ts`));
  const { html, state, pending } = await renderParts(server.default, {});
  show(html + state);
  for await (const chunk of pending) {
    appendChunk(chunk);
  }
  vi.resetModules();
  const { start } = await import('../src/runtime/loader.ts');
  stop = start({ load: (id) => import(modules.get(id)!) });
  expect(text('.name')).toBe('User 1');
  let whilePending: string | undefined;
  const observer = new MutationObserver(() => {
    if (whilePending === undefined && document.querySelector('.pending')) {
      whilePending = text('.name');
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  try {
    click(document.querySelector('.next')!);
    await waitFor(() => expect(text('.name')).toBe('User 2'));
  } finally {
    observer.disconnect();
  }
  return { whilePending, pendingAfter: document.querySelector('.pending') !== null };
}

describe('a promise passed as a prop', () => {
  // The child shows that it loads, with the old value, and then the new value without it.
  it('loads a memo of the prop again when the parent passes a new promise', async () => {
    expect(await loadNextUser('promiseParent')).toEqual({
      whilePending: 'User 1',
      pendingAfter: false,
    });
  });

  it('does the same for a destructured prop', async () => {
    expect(await loadNextUser('promiseParentDestructured')).toEqual({
      whilePending: 'User 1',
      pendingAfter: false,
    });
  });
});

/** The records of the scopes of a render, as the server holds them before it writes them. */
async function serverRecords(name: string, props: unknown): Promise<Record<number, unknown>> {
  const server = await import(file(`${name}.brm.ts`));
  const { Context } = await import('../src/runtime/server.ts');
  const ctx = new Context();
  await server.default(props, ctx);
  return toRecords(Object.fromEntries(ctx.state));
}

/** The fields of scope records that `clientRecords` reads, from records of the server. */
function toRecords(state: PageState): Record<number, unknown> {
  return Object.fromEntries(
    Object.entries(state).map(([id, record]) => [
      id,
      {
        k: record.k,
        p: record.p,
        o: record.o,
        m: record.m,
        i: record.i,
        c: record.c,
        // Both sides hold a function for a client function. They compare by kind.
        s: (record.s ?? []).map((value) => (typeof value === 'function' ? 'fn' : value)),
      },
    ]),
  );
}

/** Moves an ID by a number. An ID inside a block or a `#loading` body, such as `0.1`, moves by its first number. */
function shift(value: number | string, amount: number): number | string {
  if (typeof value === 'number') {
    return value + amount;
  }
  const dot = value.indexOf('.');
  return dot === -1
    ? Number(value) + amount
    : `${Number(value.slice(0, dot)) + amount}${value.slice(dot)}`;
}

/** The same fields of the scopes that the client read from the page, with IDs moved by `by`. */
async function clientRecords(ids: string[], by = 0): Promise<Record<number, unknown>> {
  const client = await import('../src/runtime/client.ts');
  return Object.fromEntries(
    ids.map((id) => {
      const scope = client.scopes.get(shift(id, by))!;
      const back = (value: number | string | undefined): number | string | undefined =>
        value === undefined ? undefined : shift(value, -by);
      return [
        id,
        {
          k: scope.k,
          p: back(scope.p?.id),
          o: back(scope.o?.id),
          m: scope.m,
          i: scope.i,
          c:
            scope.c &&
            Object.fromEntries(
              Object.entries(scope.c).map(([anchor, child]) => [anchor, back(child)]),
            ),
          s: scope.s.map((value) => (typeof value === 'function' ? 'fn' : value)),
        },
      ];
    }),
  );
}

/** The labels of the rows of `packed.brm`. */
const labels = (): string[] =>
  [...document.querySelectorAll('.label')].map((label) => label.textContent!);
/** The tags of each row of `packed.brm`. */
const tags = (): string[] =>
  [...document.querySelectorAll('.row')].map((row) =>
    [...row.querySelectorAll('em')].map((em) => em.textContent).join(' '),
  );

describe('scopes in groups', () => {
  const rows = [
    { id: '1', label: 'One', tags: ['a', 'b'] },
    { id: '2', label: 'Two', tags: ['c', 'd'] },
    { id: '3', label: 'Three', tags: ['e', 'f'] },
  ];

  it('writes list items as groups and reads every field of their scopes back', async () => {
    const expected = await serverRecords('packed', { initial: rows });
    const server = await import(file('packed.brm.ts'));
    const { state } = await renderParts(server.default, { initial: rows });
    // The items of each list are in a group, not in a record each.
    expect(state).toContain('g:');
    expect(state).not.toMatch(/k:2,p:0/);
    await resume('packed', { initial: rows });
    // Kinds, parents, owners, items, child components and slots, for every kind of group:
    // items whose item is their first slot, items with their own item, nested lists, the
    // root scopes of components in items, and items of a Set and of #repeat.
    // The core starts on the first event, or when something asks for it.
    const client = await import('../src/runtime/client.ts');
    document.dispatchEvent(new Event('brumate:core'));
    await waitFor(() => expect(client.scopes.get(0)).toBeDefined());
    expect(await clientRecords(Object.keys(expected))).toEqual(expected);
  });

  it('moves the scope of children, and of the holder of passed children', async () => {
    const server = await import(file('blockPassed.brm.ts'));
    const { html, state } = await renderParts(server.default, {});
    show(html + moved(state));
    vi.resetModules();
    const client = await import('../src/runtime/client.ts');
    await (
      await import('../src/runtime/client-routes.ts')
    ).ready;
    client.init({
      load: async (id) => ({ id, props: {}, g: {}, load: async () => ({}) }),
      listen: () => {},
    });
    // Children render with the scope that wrote them, at its new ID.
    const children = [...client.scopes.values()].flatMap((scope) =>
      scope.s.filter(
        (value): value is { from: unknown } =>
          typeof value === 'object' && value !== null && 'ref' in value,
      ),
    );
    expect(children.length).toBeGreaterThan(0);
    for (const value of children) {
      expect(value.from).toBeDefined();
    }
    // The component that passes its children on knows where they are, at its new ID too.
    const holders = [...client.scopes.values()].filter((scope) => scope.f !== undefined);
    expect(holders.length).toBeGreaterThan(0);
    for (const scope of holders) {
      expect(client.scopes.get(scope.f!.id)).toBe(scope.f);
    }
    client.dispose();
  });

  it('moves the IDs of scopes in groups', async () => {
    const expected = await serverRecords('packed', { initial: rows });
    const server = await import(file('packed.brm.ts'));
    const { html, state } = await renderParts(server.default, { initial: rows });
    show(html + moved(state));
    vi.resetModules();
    const client = await import('../src/runtime/client.ts');
    await (
      await import('../src/runtime/client-routes.ts')
    ).ready;
    client.init({
      load: async (id) => ({ id, props: {}, g: {}, load: async () => ({}) }),
      listen: () => {},
    });
    expect(client.scopes.get(1)).toBeUndefined();
    expect(await clientRecords(Object.keys(expected), 5)).toEqual(expected);
    client.dispose();
  });

  it('settles promises in the slots of scopes in groups', async () => {
    const { streamState } = await import('../src/runtime/server.ts');
    let settle!: (value: number) => void;
    const pending = new Promise<number>((done) => {
      settle = done;
    });
    const records: string[] = [];
    const done = streamState(
      {
        0: { k: 1, m: 'Test', s: [] },
        1: { k: 2, p: 0, s: [pending], i: pending },
        2: { k: 2, p: 0, s: [7], i: 7 },
        // A record with fields that groups do not hold keeps its own.
        3: { k: 2, p: 0, s: [8], x: { theme: 0 } },
      },
      (record) => {
        records.push(stateScript(record, records.length === 0, { define: records.length === 0 }));
      },
    );
    expect(records[0]).toContain('g:');
    expect(records[0]).toContain('3:');
    show(records[0]!);
    vi.resetModules();
    const client = await import('../src/runtime/client.ts');
    client.init({
      load: async () => ({ id: 'Test', props: {}, g: {} }),
      listen: () => {},
    });
    expect(client.scopes.get(2)!.i).toBe(7);
    expect(client.scopes.get(3)!.x).toEqual({ theme: 0 });
    expect(client.scopes.get(3)!.p).toBe(client.scopes.get(0));
    expect(() => client.get(client.scopes.get(1)!, 0)).toThrow('still loading');
    settle(42);
    await done;
    appendChunk(records[1]!);
    await waitFor(() => expect(client.get(client.scopes.get(1)!, 0)).toBe(42));
    client.dispose();
  });

  it('updates, moves, adds and removes items of groups', async () => {
    await resume('packed', { initial: rows });
    // The key of each item is its id, which the client reads from the item of its scope.
    click(document.querySelector('.reverse')!);
    await waitFor(() => expect(labels()).toEqual(['Three', 'Two', 'One']));
    click(document.querySelectorAll('.label')[2]!);
    await waitFor(() => expect(labels()).toEqual(['Three', 'Two', 'One!']));

    // A component in an item calls a function of the item's scope, its owner.
    click(document.querySelectorAll('.row')[1]!.querySelector('button')!);
    await waitFor(() => expect(tags()).toEqual(['0:e 1:f', '0:c 1:d 2:3', '0:a 1:b']));

    click(document.querySelector('.add')!);
    await waitFor(() => expect(labels()).toEqual(['Three', 'Two', 'One!', 'Row 4']));
    click(document.querySelector('.drop')!);
    await waitFor(() => expect(labels()).toEqual(['Two', 'One!', 'Row 4']));
    expect(tags()).toEqual(['0:c 1:d 2:3', '0:a 1:b', '0:new']);

    click(document.querySelector('.pick')!);
    await waitFor(() =>
      expect([...document.querySelectorAll('.picked')].map((li) => li.textContent)).toEqual([
        'a',
        'b',
        'c',
      ]),
    );
    click(document.querySelector('.more')!);
    await waitFor(() =>
      expect([...document.querySelectorAll('b')].map((b) => b.textContent)).toEqual([
        '0',
        '1',
        '2',
      ]),
    );
  });
});

function texts(selector: string): string[] {
  return [...document.querySelectorAll(selector)].map((node) => node.textContent!);
}

/** The labels of the items of `compact.brm`. */
function rowLabels(): string[] {
  return texts('ul .label');
}

function renameAt(index: number): void {
  click(document.querySelectorAll('ul .rename')[index]!);
}

/** Renames, moves, removes, empties and fills the list, which has one element per item. */
async function exercise(): Promise<void> {
  // The button has no anchor: its handler runs with the scope of the `<li>` around it.
  expect(document.querySelector('ul .rename')!.hasAttribute('b-b')).toBe(false);
  // A text that is the whole content of its element. An empty one has no text node.
  expect(document.querySelector('ul .note')!.childNodes).toHaveLength(0);
  renameAt(1);
  await waitFor(() => expect(rowLabels()).toEqual(['One', 'Two!', 'Three']));
  expect(texts('ul .note')).toEqual(['', '', 'x']);
  expect(document.querySelectorAll('ul li')[1]!.classList.contains('marked')).toBe(true);
  renameAt(0);
  await waitFor(() => expect(texts('ul .note')).toEqual(['1', '', 'x']));

  const first = document.querySelector('ul li');
  click(document.querySelector('.reverse')!);
  await waitFor(() => expect(rowLabels()).toEqual(['Three', 'Two!', 'One!']));
  // Items move: the element stays the same.
  expect(document.querySelectorAll('ul li')[2]).toBe(first);
  // A list whose items have two elements keeps its item markers.
  expect(texts('dd')).toEqual(['Three', 'Two!', 'One!']);
  // After the move, the handler still runs for its own item.
  renameAt(0);
  await waitFor(() => expect(rowLabels()).toEqual(['Three!', 'Two!', 'One!']));

  click(document.querySelector('.drop')!);
  await waitFor(() => expect(rowLabels()).toEqual(['Two!', 'One!']));
  expect(texts('dt')).toEqual(['2', '1']);

  // The fallback has an element with an anchor of its own. It is not an item.
  click(document.querySelector('.clear')!);
  await waitFor(() => expect(texts('ul li')).toEqual(['Nothing']));
  click(document.querySelector('.pick')!);
  await waitFor(() =>
    expect(document.querySelector('ul li')!.classList.contains('odd')).toBe(true),
  );
  click(document.querySelector('.add')!);
  await waitFor(() => expect(rowLabels()).toEqual(['New']));
  expect(texts('ul li')).toEqual(['NewRename']);
  click(document.querySelector('.add')!);
  await waitFor(() => expect(rowLabels()).toEqual(['New', 'New']));
  // Items that the client renders work the same way.
  renameAt(1);
  await waitFor(() => expect(rowLabels()).toEqual(['New', 'New!']));
  expect(texts('ul .note')).toEqual(['', '1']);
  expect(texts('dd')).toEqual(['New', 'New!']);
}

describe('compact markup', () => {
  const initial = [
    { id: '1', label: 'One', note: '' },
    { id: '2', label: 'Two', note: 2 },
    { id: '3', label: 'Three', note: 'x' },
  ];

  it('updates, moves and removes items, and finds the scope of handlers', async () => {
    await resume('compact', { initial });
    // The items are inside the block of the #for, block 0.
    expect(document.querySelector('ul li')!.getAttribute('b-b')).toBe('0.0:0');
    await exercise();
  }, 20_000);

  it('works after navigation moves the IDs of the page', async () => {
    document.body.innerHTML =
      '<script b-state b-scopes b-next="5" b-route="root">$bR(($R,$b)=>({}))</script>';
    const server = await import(file('compact.brm.ts'));
    const { html, state } = await renderParts(server.default, { initial });
    const page = `<!doctype html><html><body>${html}${state.replace('<script ', '<script b-route="root" ')}</body></html>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(page, { headers: { 'content-type': 'text/html' } })),
    );
    const { navigate } = await import('../src/runtime/navigate.ts');
    await navigate({ url: '/compact', push: true, leave: async () => {}, enter: () => {} });
    expect(fetch).toHaveBeenCalledTimes(1);
    // The anchors of items and of texts in elements moved by 5, as the state does.
    expect(document.querySelector('ul li')!.getAttribute('b-b')).toBe('5.0:0');
    expect(document.querySelector('ul .label')!.getAttribute('b-b')).toBe('5.0:1');
    for (const script of document.querySelectorAll('script[b-state]')) {
      run(script);
    }
    await startLoader();
    await exercise();
  }, 20_000);

  it('keeps bindings and the handlers of spreads working after navigation moves the IDs', async () => {
    document.body.innerHTML =
      '<script b-state b-scopes b-next="5" b-route="root">$bR(($R,$b)=>({}))</script>';
    const server = await import(file('bindParent.brm.ts'));
    const { html, state } = await renderParts(server.default, {});
    const page = `<!doctype html><html><body>${html}${state.replace('<script ', '<script b-route="root" ')}</body></html>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(page, { headers: { 'content-type': 'text/html' } })),
    );
    const { navigate } = await import('../src/runtime/navigate.ts');
    await navigate({ url: '/bound', push: true, leave: async () => {}, enter: () => {} });
    expect(document.querySelector('script[b-offset="5"]')).not.toBeNull();
    for (const script of document.querySelectorAll('script[b-state]')) {
      run(script);
    }
    await startLoader();
    // A bound child writes the signal of its parent, whose scope moved by 5.
    click(document.querySelector('.child.bound')!);
    await waitFor(() => expect(text('.parent')).toBe('open'));
  }, 20_000);

  it('moves the binding of a rest prop that a child builds after navigation', async () => {
    document.body.innerHTML =
      '<script b-state b-scopes b-next="5" b-route="root">$bR(($R,$b)=>({}))</script>';
    const server = await import(file('bindLateParent.brm.ts'));
    const { html, state } = await renderParts(server.default, {});
    const page = `<!doctype html><html><body>${html}${state.replace('<script ', '<script b-route="root" ')}</body></html>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(page, { headers: { 'content-type': 'text/html' } })),
    );
    const { navigate } = await import('../src/runtime/navigate.ts');
    await navigate({ url: '/bound', push: true, leave: async () => {}, enter: () => {} });
    expect(document.querySelector('script[b-offset="5"]')).not.toBeNull();
    for (const script of document.querySelectorAll('script[b-state]')) {
      run(script);
    }
    await startLoader();
    // The binding in the state moved by 5 too, so the child that the click builds writes the parent.
    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelector('.child.later')).not.toBeNull());
    click(document.querySelector('.child.later')!);
    await waitFor(() => expect(text('.parent')).toBe('open'));
  }, 20_000);

  it('moves the binding and the setter of a rest prop after navigation', async () => {
    document.body.innerHTML =
      '<script b-state b-scopes b-next="5" b-route="root">$bR(($R,$b)=>({}))</script>';
    const server = await import(file('bindLateSetter.brm.ts'));
    const { html, state } = await renderParts(server.default, {});
    const page = `<!doctype html><html><body>${html}${state.replace('<script ', '<script b-route="root" ')}</body></html>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(page, { headers: { 'content-type': 'text/html' } })),
    );
    const { navigate } = await import('../src/runtime/navigate.ts');
    await navigate({ url: '/bound', push: true, leave: async () => {}, enter: () => {} });
    expect(document.querySelector('script[b-offset="5"]')).not.toBeNull();
    for (const script of document.querySelectorAll('script[b-state]')) {
      run(script);
    }
    await startLoader();
    // The binding in the state moved by 5 too, so the child that the click builds writes the parent.
    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelector('.child.later')).not.toBeNull());
    click(document.querySelector('.child.later')!);
    await waitFor(() => expect(text('.parent')).toBe('open'));
  }, 20_000);

  it('keeps working after a hot update renders the page again', async () => {
    await resume('compact', { initial });
    renameAt(0);
    await waitFor(() => expect(rowLabels()).toEqual(['One!', 'Two', 'Three']));
    const { plan } = compile(readFileSync(join(input, 'compact.brm'), 'utf8'), {
      filename: 'compact.brm',
    });
    const names = Object.fromEntries(
      [...plan.scopes.values()].map((layout) => [
        layout.scope.id,
        layout.slots.map((slot) => slot.name),
      ]),
    );
    const core = await import('../src/runtime/client.ts');
    core.remount([{ id: plan.id, before: names, after: names, signals: ['rows'] }]);
    core.leavePage();
    const server = await import(file('compact.brm.ts'));
    const { html, state } = await renderParts(server.default, { initial });
    show(html + state);
    core.init({ load: (name: string) => import(modules.get(name)!), listen: () => {} } as never);
    await waitFor(() => expect(rowLabels()).toEqual(['One!', 'Two', 'Three']));
    renameAt(2);
    await waitFor(() => expect(rowLabels()).toEqual(['One!', 'Two', 'Three!']));
    click(document.querySelector('.reverse')!);
    await waitFor(() => expect(rowLabels()).toEqual(['Three!', 'Two', 'One!']));
  });
});

/**
 * For each list of the component of `name.brm`, by the code of its list:
 * `taken` when the server left the items out of the state, so the client
 * takes them from the list, and `written` when it wrote them.
 */
async function lists(
  name: string,
  props: unknown,
  state?: PageState,
  sources?: Map<number | string, readonly [number | string, number]>,
): Promise<Record<string, string>> {
  const { plan } = compile(readFileSync(join(input, `${name}.brm`), 'utf8'), {
    filename: `${name}.brm`,
  });
  const codes = new Map<number, string>();
  for (const scope of plan.bodyScopes.values()) {
    if (scope.block?.kind === 'for' && scope.block.body === scope.body) {
      codes.set(scope.id, scope.block.list.code.trim());
    }
  }
  const { Context, packState } = await import('../src/runtime/server.ts');
  const { OWNER, SOURCE } = await import('../src/runtime/shared.ts');
  if (!state) {
    const ctx = new Context();
    await (await import(file(`${name}.brm.ts`))).default(props, ctx);
    state = Object.fromEntries(ctx.state);
    sources = ctx.sources;
  }
  const component = (id: number): string | undefined => {
    for (let record = state![id]; record; record = state![record.p ?? record.o ?? -1]) {
      if (record.m !== undefined) {
        return record.m;
      }
    }
    return undefined;
  };
  const result: Record<string, string> = {};
  for (const [k, base, flags] of (packState(state, sources).g ?? []) as number[][]) {
    if (flags! & OWNER || component(base!) !== plan.id || !codes.has(k!)) {
      continue;
    }
    const kind = flags! & SOURCE ? 'taken' : 'written';
    const code = codes.get(k!)!;
    result[code] = result[code] === undefined || result[code] === kind ? kind : 'mixed';
  }
  return result;
}

/** Moves, adds, removes and changes items of every list of `sourced.brm`. */
async function change(): Promise<void> {
  expect(texts('.todos .toggle')).toEqual(['One', 'Two', 'Three', 'Four']);
  // A block script in the item body reads the item.
  click(document.querySelectorAll('.todos .toggle')[1]!);
  await waitFor(() => expect(texts('.finished li')).toEqual(['One', 'Two', 'Three']));
  expect(texts('.open li')).toEqual(['Four']);
  click(document.querySelector('.reverse')!);
  await waitFor(() => expect(texts('.todos .toggle')).toEqual(['Four', 'Three', 'Two', 'One']));
  click(document.querySelectorAll('.todos .toggle')[0]!);
  await waitFor(() => expect(texts('.finished li')).toEqual(['Four', 'Three', 'Two', 'One']));
  expect(document.querySelector('.todos li')!.classList.contains('done')).toBe(true);
  click(document.querySelector('.add')!);
  await waitFor(() => expect(texts('.todos .toggle')).toHaveLength(5));
  click(document.querySelector('.drop')!);
  await waitFor(() => expect(texts('.todos .toggle')).toEqual(['Three', 'Two', 'One', 'New 5']));
  click(document.querySelectorAll('.todos .toggle')[2]!);
  await waitFor(() => expect(texts('.open li')).toEqual(['One']));
  expect(texts('.todos .label')).toEqual(['3L1', '3L2', '2L1', '2L2', '1L1', '1L2', '5L1', '5L2']);
  click(document.querySelector('.relabel')!);
  await waitFor(() => expect(texts('.todos .label').slice(0, 3)).toEqual(['3L2', '3L1', '3L3']));
  click(document.querySelector('.pick')!);
  await waitFor(() => expect(texts('.picked li')).toEqual(['a', 'b', 'c']));
  expect(texts('.prop')).toEqual(['x', 'y']);
  click(document.querySelector('.rename')!);
  await waitFor(() => expect(texts('.prop')).toEqual(['z', 'y', 'x']));
  expect(texts('.names li')).toHaveLength(3);
  click(document.querySelector('.regroup')!);
  await waitFor(() => expect(texts('.groups b')).toEqual(['c3', 'c4', 'c1', 'c2']));
}

describe('list items taken from their list', () => {
  const initial = [
    { id: '1', title: 'One', done: true },
    { id: '2', title: 'Two', done: false },
    { id: '3', title: 'Three', done: true },
    { id: '4', title: 'Four', done: false },
  ];

  it('leaves out the items of lists of signals, memos, props and Sets, and only those', async () => {
    expect(await lists('sourced', { initial })).toEqual({
      // A signal, a signal in a list item, a memo, a Set, and a list whose item no slot holds.
      todos: 'taken',
      labels: 'taken',
      finished: 'taken',
      picked: 'taken',
      names: 'taken',
      groups: 'taken',
      // Computed lists and lists in an item keep their items.
      'todos.filter((todo) => !todo.done)': 'written',
      'group.children': 'written',
    });
    expect(await lists('SourcedList', { items: ['x', 'y'] })).toEqual({ items: 'taken' });
  });

  it('writes the items when the list does not hold them at their position', async () => {
    const { Context } = await import('../src/runtime/server.ts');
    const ctx = new Context();
    await (await import(file('sourced.brm.ts'))).default({ initial }, ctx);
    const state = structuredClone(Object.fromEntries(ctx.state));
    const todos = state[0]!.s![0] as unknown[];
    // The record of the list is not in this state, as for a `#loading` body that streams later.
    const { 0: root, ...rest } = state;
    expect(
      (await lists('sourced', {}, { ...rest, 0: { k: 1, m: root!.m } }, ctx.sources)).todos,
    ).toBe('written');
    // The slot holds a promise.
    expect(
      (
        await lists(
          'sourced',
          {},
          { ...state, 0: { ...root, s: [Promise.resolve(todos)] } },
          ctx.sources,
        )
      ).todos,
    ).toBe('written');
    // An item is another value than the one at its position.
    expect(
      (
        await lists(
          'sourced',
          {},
          { ...state, 0: { ...root, s: [todos.toReversed()] } },
          ctx.sources,
        )
      ).todos,
    ).toBe('written');
    // A copy from `structuredClone` keeps the items of the list the same objects.
    expect((await lists('sourced', {}, state, ctx.sources)).todos).toBe('taken');
  });

  it('reads every field of every scope back', async () => {
    const expected = await serverRecords('sourced', { initial });
    await resume('sourced', { initial });
    const client = await import('../src/runtime/client.ts');
    document.dispatchEvent(new Event('brumate:core'));
    await waitFor(() => expect(client.scopes.get(0)).toBeDefined());
    expect(await clientRecords(Object.keys(expected))).toEqual(expected);
  });

  it('reads them back after navigation moves the IDs', async () => {
    const expected = await serverRecords('sourced', { initial });
    const server = await import(file('sourced.brm.ts'));
    const { html, state } = await renderParts(server.default, { initial });
    show(html + moved(state));
    vi.resetModules();
    const client = await import('../src/runtime/client.ts');
    await (
      await import('../src/runtime/client-routes.ts')
    ).ready;
    client.init({
      load: async (id) => ({ id, props: {}, g: {}, load: async () => ({}) }),
      listen: () => {},
    });
    expect(client.scopes.get(1)).toBeUndefined();
    expect(await clientRecords(Object.keys(expected), 5)).toEqual(expected);
    client.dispose();
  });

  it('moves, adds, removes and changes items after it resumes', async () => {
    await resume('sourced', { initial });
    expect(document.querySelector('.todos li')!.hasAttribute('b-b')).toBe(true);
    await change();
  }, 20_000);

  it('does the same after navigation moves the IDs of the page', async () => {
    document.body.innerHTML =
      '<script b-state b-scopes b-next="5" b-route="root">$bR(($R,$b)=>({}))</script>';
    const server = await import(file('sourced.brm.ts'));
    const { html, state } = await renderParts(server.default, { initial });
    const page = `<!doctype html><html><body>${html}${state.replace('<script ', '<script b-route="root" ')}</body></html>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(page, { headers: { 'content-type': 'text/html' } })),
    );
    const { navigate } = await import('../src/runtime/navigate.ts');
    await navigate({ url: '/sourced', push: true, leave: async () => {}, enter: () => {} });
    expect(document.querySelector('script[b-offset="5"]')).not.toBeNull();
    for (const script of document.querySelectorAll('script[b-state]')) {
      run(script);
    }
    await startLoader();
    await change();
  }, 20_000);

  it('keeps working after a hot update renders the page again', async () => {
    await resume('sourced', { initial });
    click(document.querySelector('.reverse')!);
    await waitFor(() => expect(texts('.todos .toggle')).toEqual(['Four', 'Three', 'Two', 'One']));
    const { plan } = compile(readFileSync(join(input, 'sourced.brm'), 'utf8'), {
      filename: 'sourced.brm',
    });
    const names = Object.fromEntries(
      [...plan.scopes.values()].map((layout) => [
        layout.scope.id,
        layout.slots.map((slot) => slot.name),
      ]),
    );
    const core = await import('../src/runtime/client.ts');
    core.remount([{ id: plan.id, before: names, after: names, signals: ['todos'] }]);
    core.leavePage();
    const server = await import(file('sourced.brm.ts'));
    const { html, state } = await renderParts(server.default, { initial });
    show(html + state);
    core.init({ load: (name: string) => import(modules.get(name)!), listen: () => {} } as never);
    await waitFor(() => expect(texts('.todos .toggle')).toEqual(['Four', 'Three', 'Two', 'One']));
    click(document.querySelectorAll('.todos .toggle')[0]!);
    await waitFor(() => expect(texts('.finished li')).toEqual(['Four', 'Three', 'One']));
    click(document.querySelector('.reverse')!);
    await waitFor(() => expect(texts('.todos .toggle')).toEqual(['One', 'Two', 'Three', 'Four']));
  });

  it('takes items in a #loading body that streams later from that body only', async () => {
    vi.resetModules();
    const fresh = await import(`${file('sourcedLoading.brm.ts')}?taken`);
    const { Context } = await import('../src/runtime/server.ts');
    // The records of the server, the page's and the body's.
    const ctx = new Context();
    const bodies: Promise<{ ctx: InstanceType<typeof Context> }>[] = [];
    ctx.watch((boundary) => bodies.push(boundary.render));
    await fresh.default({}, ctx);
    const { html, state, pending } = await renderParts(fresh.default, {});
    show(html + state);
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });
    expect(text('.fallback')).toBe('Loading');
    fresh.release('Ada');
    const [body] = await Promise.all(bodies);
    for await (const chunk of pending) {
      // The list of the body is in the body's record. The page's list is in the page's record.
      expect(chunk).toMatch(/b-scopes/);
      appendChunk(chunk);
    }
    const { packState } = await import('../src/runtime/server.ts');
    const { SOURCE } = await import('../src/runtime/shared.ts');
    const flags = (packState(body!.ctx.state, body!.ctx.sources).g ?? []).map(
      (group) => (group[2] as number) & SOURCE,
    );
    // One group takes its items, from the body's signal. The other writes them.
    expect(flags.toSorted()).toEqual([0, SOURCE]);
    const expected = {
      ...toRecords(Object.fromEntries(ctx.state)),
      ...toRecords(Object.fromEntries(body!.ctx.state)),
    };
    const client = await import('../src/runtime/client.ts');
    document.dispatchEvent(new Event('brumate:core'));
    await waitFor(() => expect(client.scopes.get(0)).toBeDefined());
    expect(await clientRecords(Object.keys(expected))).toEqual(expected);

    expect(texts('.word')).toEqual(['Ada', 'later']);
    click(document.querySelector('.word')!);
    await waitFor(() => expect(texts('.word')).toEqual(['later', 'Ada']));
    click(document.querySelector('.reverse')!);
    await waitFor(() => expect(texts('.todo')).toEqual(['Two', 'One']));
  });
});

/** A stub of `fetch` with the arguments that the runtime passes. */
type Fetch = (url: string, init?: RequestInit) => Promise<Response | undefined>;

/** Answers server function calls with `rpc`, and other requests with a page that names its URL. */
async function serve(name: string): Promise<{ fetch: Mock<Fetch> }> {
  vi.resetModules();
  const server = await import(file(`${name}.brm.ts`));
  const runtime = await import('../src/runtime/server.ts');
  const fetch = vi.fn<Fetch>(async (url, init) =>
    url.startsWith('/_brumate/')
      ? runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init))
      : new Response(
          `<!doctype html><html><head><title>Next</title></head><body><p class="page">${new URL(url, location.href).pathname}</p></body></html>`,
          { headers: { 'content-type': 'text/html' } },
        ),
  );
  vi.stubGlobal('fetch', fetch);
  const { html, state } = await runtime.render(
    server.default,
    {},
    { request: new Request('http://localhost/') },
  );
  show(html + state);
  vi.resetModules();
  const { start } = await import('../src/runtime/loader.ts');
  stop = start({ load: (id) => import(modules.get(id)!) });
  return { fetch };
}

describe('redirects from server functions', () => {
  it('navigates on the client after a server function call redirects', async () => {
    history.replaceState(null, '', '/');
    const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
    const { fetch } = await serve('session');
    const length = history.length;
    click(document.querySelector('.admin')!);
    await waitFor(() => expect(text('.page')).toBe('/admin'));
    expect(location.pathname).toBe('/admin');
    // A new entry, as for a form post that redirects.
    expect(history.length).toBe(length + 1);
    expect(fetch.mock.lastCall![0]).toBe(`${location.origin}/admin`);
    expect(fetch.mock.lastCall![1]?.method).toBeUndefined();
    expect(assign).not.toHaveBeenCalled();
    // Another site loads in full.
    const other = new CustomEvent('brumate:redirect', {
      detail: 'https://example.com/',
      cancelable: true,
    });
    expect(document.dispatchEvent(other)).toBe(true);
    assign.mockRestore();
  });

  it('navigates on the client after the form of an $action redirects', async () => {
    history.replaceState(null, '', '/');
    const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
    await serve('redirecting');
    const form = document.querySelector<HTMLFormElement>('.go')!;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => expect(text('.page')).toBe('/done'));
    expect(location.pathname).toBe('/done');
    expect(document.title).toBe('Next');
    expect(assign).not.toHaveBeenCalled();
    assign.mockRestore();
  });
});

/** A `<main>` with one route in the children slot of the layout with scope 0. */
function region(route: string, root: number, html: string): string {
  return `<main><!--R0:children:${root}:${encodeURIComponent(route)}-->${html}<!--/R--></main>`;
}

describe('navigation after a write', () => {
  it('does not compute the memos of the new routes again', async () => {
    history.replaceState(null, '', '/');
    vi.resetModules();
    const counter = await import(file('counter.brm.ts'));
    const search = await import(file('search.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    const first = await runtime.render(counter.default, {}, { base: 1, route: 'root' });
    const next = Number(/b-next="(\d+)"/.exec(first.state)![1]);
    const second = await runtime.render(search.default, {}, { base: next, route: 'root' });
    const later: string[] = [];
    for await (const chunk of second.pending) {
      later.push(chunk);
    }
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn<Fetch>(async (url, init) => {
        if (url.startsWith('/_brumate/')) {
          calls.push(url);
          return runtime.handleRequest(search.rpc, new Request(`http://localhost${url}`, init));
        }
        return new Response(
          `<!doctype html><html><head></head><body><a class="link" href="/b">B</a>${region('/b', next, second.html)}${second.state}</body></html>${later.join('')}`,
          { headers: { 'content-type': 'text/html' } },
        );
      }),
    );
    show(`<a class="link" href="/b">B</a>${region('/', 1, first.html)}${first.state}`);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({ load: (id) => import(modules.get(id)!) });

    click(document.querySelector('button')!);
    await waitFor(() => expect(text('p')).toBe('1 / 2'));
    // The link keeps the layout, and replaces only the route.
    document.querySelector<HTMLAnchorElement>('.link')!.click();
    await waitFor(() => expect(items()).toEqual(['apple', 'apricot', 'banana']));
    // The test DOM does not run the state records that navigation added.
    document.querySelectorAll('script[b-roots]').forEach(run);
    await new Promise((done) => setTimeout(done, 100));
    expect(location.pathname).toBe('/b');
    expect(calls).toEqual([]);
    // Its memos still load when their inputs change.
    const field = document.querySelector('input')!;
    field.value = 'b';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => expect(items()).toEqual(['banana']));
    expect(calls).toHaveLength(1);
  });

  it('updates a layout that reads the route with the new page, before the code of the page loads', async () => {
    history.replaceState(null, '', '/');
    vi.resetModules();
    const where = await import(file('where.brm.ts'));
    const counter = await import(file('counter.brm.ts'));
    const search = await import(file('search.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    const request = new Request('http://localhost/');
    const layout = await runtime.render(where.default, {}, { base: 0, request });
    const root = Number(/b-next="(\d+)"/.exec(layout.state)![1]);
    const first = await runtime.render(counter.default, {}, { base: root, route: 'root' });
    const next = Number(/b-next="(\d+)"/.exec(first.state)![1]);
    const second = await runtime.render(search.default, {}, { base: next, route: 'root' });
    const later: string[] = [];
    for await (const chunk of second.pending) {
      later.push(chunk);
    }
    vi.stubGlobal(
      'fetch',
      vi.fn<Fetch>(
        async () =>
          new Response(
            `<!doctype html><html><head></head><body>${layout.html}<a class="link" href="/b">B</a>${region('/b', next, second.html)}${second.state}</body></html>${later.join('')}`,
            { headers: { 'content-type': 'text/html' } },
          ),
      ),
    );
    show(
      `${layout.html}<a class="link" href="/b">B</a>${region('/', root, first.html)}${layout.state}${first.state}`,
    );
    // The code of the new page loads only when the test lets it.
    let release: (() => void) | undefined;
    const held = new Promise<void>((done) => {
      release = done;
    });
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({
      load: (id) => {
        const loaded = import(modules.get(id)!);
        return modules.get(id)!.endsWith('/search.brm.client.ts')
          ? held.then(() => loaded)
          : loaded;
      },
    });

    expect(text('.where')).toBe('/ - -');
    click(document.querySelector('button')!);
    await waitFor(() => expect(text('main p')).toBe('1 / 2'));
    // A browser runs the state records as navigation inserts them, which starts the code of the
    // new page loading. The test DOM does not, so an observer runs them.
    const observer = new MutationObserver(() => {
      for (const script of document.querySelectorAll('script[b-roots]:not([data-ran])')) {
        script.setAttribute('data-ran', '');
        run(script);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
    onTestFinished(() => observer.disconnect());
    document.querySelector<HTMLAnchorElement>('.link')!.click();
    await waitFor(() => expect(items()).toEqual(['apple', 'apricot', 'banana']));
    // The layout shows the new path in the frame that shows the new page, while the code of
    // the page still loads.
    await new Promise((done) => setTimeout(done, 50));
    expect(text('.where')).toBe('/b - -');
    release!();
  });
});

describe('unmount', () => {
  it('removes the scopes of a mount, so a refresh later does not load its memos', async () => {
    vi.resetModules();
    const server = await import(file('refreshList.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push(decodeURIComponent(url).split('#')[1]!);
      return runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init));
    });
    const { createMount } = await import('../src/runtime/testing.ts');
    const mount = createMount({ load: (id) => import(modules.get(id)!) });
    const first = await mount(server.default, {});
    first.click('.add');
    await first.waitFor(() => expect(first.text('.names')).toContain('Grace'));
    first.unmount();
    calls.length = 0;
    const second = await mount(server.default, {});
    second.click('.add');
    await second.waitFor(() => expect(calls).toEqual(['add', 'list']));
    await new Promise((done) => setTimeout(done, 100));
    // Only the memo of the mount in the page loads again.
    expect(calls).toEqual(['add', 'list']);
    second.unmount();
  });
});

/** What the effects of `offscreen.brm` logged. */
function offscreenLog(): string[] {
  return ((globalThis as { offscreenLog?: string[] }).offscreenLog ??= []);
}

function offscreenElement(selector: string): HTMLElement {
  return document.querySelector<HTMLElement>(selector)!;
}

/** True for an element that `#offscreen` hides with an inline `display: none !important`. */
function isOffscreenHidden(selector: string): boolean {
  const style = offscreenElement(selector).style;
  return (
    style.getPropertyValue('display') === 'none' &&
    style.getPropertyPriority('display') === 'important'
  );
}

function pressKey(name: string): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: name }));
}

function pause(): Promise<void> {
  return new Promise((done) => setTimeout(done, 50));
}

describe('#offscreen', () => {
  it('keeps the top-level text of a hidden body that the browser rendered empty when a write reaches it', async () => {
    await resume('offscreenText', {});
    // The body is hidden at first, so the browser renders it on the first show.
    click(offscreenElement('.toggle'));
    await waitFor(() => expect(text('main')).toContain('Total 0'));
    click(offscreenElement('.toggle'));
    await waitFor(() => expect(isOffscreenHidden('.body')).toBe(true));
    // Only the hidden paragraph has text.
    expect(text('main')).toBe('Body');
    click(offscreenElement('.bump'));
    await pause();
    expect(text('main')).toBe('Body');
    // The text shows the current value when the body shows again.
    click(offscreenElement('.toggle'));
    await waitFor(() => expect(text('main')).toContain('Total 1'));
  });

  afterEach(() => {
    offscreenLog().length = 0;
  });

  it('keeps a hidden body with its state, and renders a body that was hidden at first when it shows', async () => {
    await resume('offscreen', {});
    // The body that is hidden at first is not rendered.
    expect(document.querySelector('.panel-b')).toBeNull();
    await waitFor(() => expect(offscreenLog()).toContain('a client'));

    const draft = offscreenElement('.draft') as HTMLInputElement;
    draft.value = 'hello';
    draft.dispatchEvent(new Event('input', { bubbles: true }));
    await waitFor(() => expect(text('.draft-text')).toBe('hello'));
    pressKey('x');
    await waitFor(() => expect(offscreenLog()).toContain('a key'));
    click(offscreenElement('.bump'));
    await waitFor(() =>
      expect(offscreenLog()).toEqual(expect.arrayContaining(['a effect 1', 'child 1'])),
    );

    offscreenLog().length = 0;
    click(offscreenElement('.tab-b'));
    await waitFor(() => expect(text('.panel-b')).toBe('B 1'));
    // The elements stay in the page, hidden with an inline style that a class does not override.
    expect(isOffscreenHidden('.panel-a')).toBe(true);
    expect(getComputedStyle(offscreenElement('.panel-a')).display).toBe('none');
    expect(isOffscreenHidden('.inline')).toBe(true);
    expect(isOffscreenHidden('.portal-a')).toBe(true);
    expect(isOffscreenHidden('.child')).toBe(true);
    // Text at the top level is emptied.
    expect(text('main')).not.toContain('Count');
    // Effects and `$client` callbacks stop.
    expect(offscreenLog()).toEqual(
      expect.arrayContaining(['a cleanup', 'a client cleanup', 'removable cleanup']),
    );

    offscreenLog().length = 0;
    click(offscreenElement('.bump'));
    click(offscreenElement('.bump'));
    click(offscreenElement('.restyle'));
    await waitFor(() => expect(text('.panel-b')).toBe('B 3'));
    // The hidden markup updates, but its effects do not run.
    expect(text('.inner')).toBe('Inner 3');
    expect(text('.portal-a')).toBe('Portal 3');
    expect(text('.child')).toBe('Child 3');
    expect(text('.late')).toBe('Late 3');
    expect(isOffscreenHidden('.late')).toBe(true);
    expect(isOffscreenHidden('.styled')).toBe(true);
    expect(text('main')).not.toContain('Count');
    pressKey('x');
    await pause();
    expect(offscreenLog()).toEqual([]);

    click(offscreenElement('.tab-a'));
    await waitFor(() =>
      expect(offscreenLog()).toEqual(
        expect.arrayContaining(['a effect 3', 'a client', 'child 3', 'removable effect 3']),
      ),
    );
    expect(isOffscreenHidden('.panel-b')).toBe(true);
    for (const selector of ['.panel-a', '.portal-a', '.child', '.late']) {
      expect(offscreenElement(selector).getAttribute('style')).toBeNull();
    }
    // Inline styles come back as they were, or as they changed while hidden.
    expect(offscreenElement('.inline').style.display).toBe('grid');
    expect(offscreenElement('.styled').style.display).toBe('block');
    expect(offscreenElement('.styled').style.color).toBe('blue');
    expect(text('main')).toContain('Count 3');
    // The same field, with what the user typed.
    expect(offscreenElement('.draft')).toBe(draft);
    expect(draft.value).toBe('hello');
    expect(text('.draft-text')).toBe('hello');

    offscreenLog().length = 0;
    pressKey('x');
    await waitFor(() => expect(offscreenLog()).toEqual(['a key']));
  });

  it('hides a nested body while any body around it is hidden', async () => {
    await resume('offscreen', {});
    click(offscreenElement('.toggle-inner'));
    await waitFor(() => expect(isOffscreenHidden('.inner')).toBe(true));
    click(offscreenElement('.tab-b'));
    await waitFor(() => expect(isOffscreenHidden('.panel-a')).toBe(true));
    click(offscreenElement('.toggle-inner'));
    await waitFor(() => expect(isOffscreenHidden('.inner')).toBe(false));
    expect(isOffscreenHidden('.panel-a')).toBe(true);
    click(offscreenElement('.toggle-inner'));
    await waitFor(() => expect(isOffscreenHidden('.inner')).toBe(true));
    click(offscreenElement('.tab-a'));
    await waitFor(() => expect(isOffscreenHidden('.panel-a')).toBe(false));
    expect(isOffscreenHidden('.inner')).toBe(true);
    click(offscreenElement('.toggle-inner'));
    await waitFor(() => expect(isOffscreenHidden('.inner')).toBe(false));
  });

  it('removes the scopes of a body whose block is removed, shown or hidden', async () => {
    await resume('offscreen', {});
    click(offscreenElement('.bump'));
    await waitFor(() => expect(offscreenLog()).toContain('removable effect 1'));
    click(offscreenElement('.remove'));
    await waitFor(() => expect(document.querySelector('.removable')).toBeNull());
    expect(offscreenLog()).toContain('removable cleanup');

    click(offscreenElement('.remove'));
    await waitFor(() => expect(document.querySelector('.removable')).not.toBeNull());
    click(offscreenElement('.tab-b'));
    await waitFor(() => expect(isOffscreenHidden('.removable')).toBe(true));
    click(offscreenElement('.remove'));
    await waitFor(() => expect(document.querySelector('.removable')).toBeNull());
    offscreenLog().length = 0;
    click(offscreenElement('.tab-a'));
    click(offscreenElement('.bump'));
    await waitFor(() => expect(offscreenLog()).toContain('a effect 2'));
    await pause();
    expect(offscreenLog().filter((entry) => entry.startsWith('removable'))).toEqual([]);
  });

  it('renders a body that is hidden at first on the client, the first time it shows', async () => {
    await resume('offscreen', { first: 'b' });
    expect(document.querySelector('.panel-a')).toBeNull();
    expect(document.querySelector('.portal-a')).toBeNull();
    expect(text('.panel-b')).toBe('B 0');
    pressKey('x');
    await pause();
    expect(offscreenLog()).toEqual([]);

    click(offscreenElement('.bump'));
    click(offscreenElement('.tab-a'));
    await waitFor(() => expect(text('.panel-a .inner')).toBe('Inner 1'));
    expect(text('main')).toContain('Count 1');
    expect(text('.portal-a')).toBe('Portal 1');
    expect(isOffscreenHidden('.panel-b')).toBe(true);
    // A body that renders runs its `$client` callbacks, and its effects wait for a change.
    await waitFor(() => expect(offscreenLog()).toContain('a client'));
    expect(offscreenLog().filter((entry) => entry.startsWith('a effect'))).toEqual([]);

    click(offscreenElement('.tab-b'));
    await waitFor(() => expect(isOffscreenHidden('.panel-a')).toBe(true));
    expect(isOffscreenHidden('.portal-a')).toBe(true);
    expect(text('main')).not.toContain('Count');
    click(offscreenElement('.tab-a'));
    await waitFor(() => expect(isOffscreenHidden('.panel-a')).toBe(false));
    expect(text('main')).toContain('Count 1');
  });

  it('works after navigation moves the IDs of the page', async () => {
    document.body.innerHTML =
      '<script b-state b-scopes b-next="5" b-route="root">$bR(($R,$b)=>({}))</script>';
    const server = await import(file('offscreen.brm.ts'));
    const { html, state } = await renderParts(server.default, {});
    const page = `<!doctype html><html><body>${html}${state.replace('<script ', '<script b-route="root" ')}</body></html>`;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(page, { headers: { 'content-type': 'text/html' } })),
    );
    const { navigate } = await import('../src/runtime/navigate.ts');
    await navigate({ url: '/offscreen', push: true, leave: async () => {}, enter: () => {} });
    // The markers of the blocks moved by 5, and keep what the body is.
    expect(document.querySelector('main')!.innerHTML).toContain('<!--b5:6:1-->');
    for (const script of document.querySelectorAll('script[b-state]')) {
      run(script);
    }
    await startLoader();
    click(offscreenElement('.tab-b'));
    await waitFor(() => expect(text('.panel-b')).toBe('B 0'));
    expect(isOffscreenHidden('.panel-a')).toBe(true);
    click(offscreenElement('.bump'));
    click(offscreenElement('.tab-a'));
    await waitFor(() => expect(isOffscreenHidden('.panel-a')).toBe(false));
    expect(text('.inner')).toBe('Inner 1');
    await waitFor(() =>
      expect(offscreenLog()).toEqual(expect.arrayContaining(['a effect 1', 'child 1'])),
    );
  });
});

describe('a dynamic tag that names a component', () => {
  it('updates its live props', async () => {
    await resume('componentTagLiveProps', {});
    expect(text('em.tag')).toBe('a');
    click(document.querySelector('.set')!);
    await waitFor(() => expect(text('em.tag')).toBe('b'));
  });

  it('updates the live props of a component that spreads its rest', async () => {
    await resume('restTagLiveProps', {});
    const link = () => document.querySelector('a')!;
    expect(link().getAttribute('title')).toBe('true');
    expect(link().classList.contains('on')).toBe(true);
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(link().getAttribute('title')).toBe('false'));
    expect(link().classList.contains('on')).toBe(false);
    expect(link().classList.contains('base')).toBe(true);
    expect(link().getAttribute('href')).toBe('/x');
  });

  it('keeps the handler of the tag through a live prop', async () => {
    await resume('restTagHandler', {});
    const link = () => document.querySelector('a.h')!;
    click(link());
    await waitFor(() => expect(text('.n')).toBe('1'));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(link().getAttribute('title')).toBe('false'));
    click(link());
    await waitFor(() => expect(text('.n')).toBe('2'));
    // The own anchor of the element stays out of the attributes that a spread wrote.
    expect(link().getAttribute('b-s')).not.toContain('b-b');
  });

  it('keeps the handler of the tag through a live prop, in a block', async () => {
    await resume('restTagHandlerLate', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('a.h')).not.toBeNull());
    const link = () => document.querySelector('a.h')!;
    click(link());
    await waitFor(() => expect(text('.n')).toBe('1'));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(link().getAttribute('title')).toBe('false'));
    click(link());
    await waitFor(() => expect(text('.n')).toBe('2'));
  });

  it('runs three handlers of one event of a component tag, in order', async () => {
    const order: string[] = [];
    (globalThis as { order?: string[] }).order = order;
    await resume('restTagMerged', {});
    const link = () => document.querySelector('a.h')!;
    click(link());
    await waitFor(() => expect(order).toEqual(['a', 'b', 'c']));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(link().getAttribute('title')).toBe('false'));
    click(link());
    await waitFor(() => expect(order).toEqual(['a', 'b', 'c', 'a', 'b', 'c']));
  });

  it('runs three handlers of one event of a component tag, in a block', async () => {
    const order: string[] = [];
    (globalThis as { order?: string[] }).order = order;
    await resume('restTagMergedLate', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('a.h')).not.toBeNull());
    const link = () => document.querySelector('a.h')!;
    click(link());
    await waitFor(() => expect(order).toEqual(['a', 'b', 'c']));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(link().getAttribute('title')).toBe('false'));
    click(link());
    await waitFor(() => expect(order).toEqual(['a', 'b', 'c', 'a', 'b', 'c']));
  });

  it('merges the handlers of a rest prop with those of a tag it passes them to', async () => {
    const order: string[] = [];
    (globalThis as { order?: string[] }).order = order;
    await resume('restTagMergedNested', {});
    click(document.querySelector('a.h')!);
    await waitFor(() => expect(order).toEqual(['a', 'b', 'c']));
    click(document.querySelector('a.h')!);
    await waitFor(() => expect(order).toEqual(['a', 'b', 'c', 'a', 'b', 'c']));
  });

  it('merges the handlers of a rest prop with those of a tag, in a block', async () => {
    const order: string[] = [];
    (globalThis as { order?: string[] }).order = order;
    await resume('restTagMergedNestedLate', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('a.h')).not.toBeNull());
    click(document.querySelector('a.h')!);
    await waitFor(() => expect(order).toEqual(['a', 'b', 'c']));
    click(document.querySelector('a.h')!);
    await waitFor(() => expect(order).toEqual(['a', 'b', 'c', 'a', 'b', 'c']));
  });

  it('runs every merged handler when the component calls its prop', async () => {
    const order: string[] = [];
    (globalThis as { order?: string[] }).order = order;
    await resume('restTagMergedCalls', {});
    const own = () => document.querySelector('.own')!;
    click(own());
    await waitFor(() => expect(order).toEqual(['a', 'b']));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(order).toEqual(['a', 'b']));
    click(own());
    await waitFor(() => expect(order).toEqual(['a', 'b', 'a', 'b']));
  });

  it('updates the live props of a component that spreads its rest, in a block', async () => {
    await resume('restTagLivePropsLate', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(document.querySelector('a')!.getAttribute('title')).toBe('true'));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('a')!.getAttribute('title')).toBe('false'));
    expect(document.querySelector('a')!.classList.contains('on')).toBe(false);
  });

  it('gives the live props only to the components that declare them', () => {
    const props = analyzeProject(
      new Map([
        [
          'Page.brm',
          `<script>
  import { $signal } from 'brumate/signals';
  import TagY from './TagY.brm';
  import Other from './Other.brm';
  let as = $signal<any>(TagY);
  let label = $signal('a');
  const choices = [TagY, Other];
</script>
<button onClick=(() => (label = 'b'))>Set</button>
<{as} label=(label) />
<Other label="static" size=(3) />`,
        ],
        [
          'TagY.brm',
          `<script>
  import { $props } from 'brumate/signals';
  const { label } = $props<{ label: string }>();
</script>
<em>{label}</em>`,
        ],
        [
          'Other.brm',
          `<script>
  import { $props } from 'brumate/signals';
  const { size } = $props<{ size: number }>();
</script>
<i>{size}</i>`,
        ],
      ]),
      (specifier) => `${specifier.slice(2)}`,
    );
    expect([...props.get('TagY.brm')!]).toEqual(['label']);
    expect([...(props.get('Other.brm') ?? [])]).toEqual([]);
  });

  it('updates its live props in a block that the browser opens', async () => {
    await resume('componentTagLivePropsLate', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('em.tag')).toBe('a'));
    click(document.querySelector('.set')!);
    await waitFor(() => expect(text('em.tag')).toBe('b'));
  });
});

describe('a component that a page gives to a part in as', () => {
  for (const name of ['gapPropsElement', 'gapPropsComponent']) {
    it(`updates a prop that a part sends to its target: ${name}`, async () => {
      await resume(name, {});
      const item = () => document.querySelector('.item')!;
      expect(item().getAttribute('aria-selected')).toBe('false');
      click(item());
      await waitFor(() => expect(item().getAttribute('aria-selected')).toBe('true'));
    });
  }
});

describe('a live style variable of a part with a component in as', () => {
  for (const name of ['gapStyleVarElement', 'gapStyleVarComponent']) {
    it(`updates the variable: ${name}`, async () => {
      await resume(name, {});
      const item = document.querySelector<HTMLElement>('.item')!;
      const variable = item.getAttribute('style')!.split(':')[0]!;
      expect(item.style.getPropertyValue(variable)).toBe('12px');
      click(document.querySelector('.grow')!);
      await waitFor(() => expect(item.style.getPropertyValue(variable)).toBe('13px'));
    });
  }
});

describe('a part that passes on the component of as to another part', () => {
  for (const name of ['gapPassOnComponent', 'gapPassOnChoice', 'gapPassOnChoiceOther']) {
    it(`updates a prop that the other part sends to its target: ${name}`, async () => {
      await resume(name, {});
      const item = () => document.querySelector('.item')!;
      expect(item().getAttribute('aria-selected')).toBe('false');
      click(item());
      await waitFor(() => expect(item().getAttribute('aria-selected')).toBe('true'));
    });
  }
});

describe('a template that names a component only in an attribute value', () => {
  /** The source of the client parts that hold the markup of the templates of a page. */
  function templateParts(name: string): string {
    return readdirSync(output)
      .filter((file) => file.startsWith(`${name}.brm.client.t`))
      .map((file) => readFileSync(join(output, file), 'utf8'))
      .join('\n');
  }

  it('gapTemplate: renders a component in `as=`', async () => {
    await resume('gapTemplate', {});
    click(document.querySelector('.tpl-add')!);
    await waitFor(() => expect(document.querySelector('.gap-row')).not.toBeNull());
    expect(document.querySelector('.gap-row')!.hasAttribute('data-target')).toBe(true);
  });

  it('gapTemplate: renders a component in another prop', async () => {
    await resume('gapTemplateProp', {});
    click(document.querySelector('.tpl-add')!);
    await waitFor(() => expect(document.querySelector('.host')).not.toBeNull());
    expect(document.querySelector('.host')!.hasAttribute('data-target')).toBe(true);
  });

  it('gapTemplate: renders the components of an expression', async () => {
    await resume('gapTemplateChoice', {});
    click(document.querySelector('.tpl-add')!);
    await waitFor(() => expect(document.querySelector('.gap-row')).not.toBeNull());
    expect(document.querySelector('.gap-row')!.hasAttribute('data-target')).toBe(true);
  });

  it('gapTemplate: leaves an import that the template does not use out of the part', async () => {
    await resume('gapTemplateUnused', {});
    click(document.querySelector('.tpl-add')!);
    await waitFor(() => expect(document.querySelector('.gap-row')).not.toBeNull());
    const code = templateParts('gapTemplateUnused');
    expect(code).toContain('GapTarget');
    expect(code).not.toContain('AsLink');
  });
});

describe('a spread on a component tag', () => {
  it('updates the props of a live spread', async () => {
    await resume('tagSpreadSpread', {});
    expect(text('em.tag')).toBe('a');
    click(document.querySelector('.set')!);
    await waitFor(() => expect(text('em.tag')).toBe('b'));
  });

  it('updates a handler that can change', async () => {
    await resume('tagSpreadHandler', {});
    click(document.querySelector('a.tag')!);
    await waitFor(() => expect(text('.n')).toBe('1'));
    click(document.querySelector('.set')!);
    await waitFor(() => expect(document.querySelector('a.tag')).not.toBeNull());
    click(document.querySelector('a.tag')!);
    await waitFor(() => expect(text('.n')).toBe('11'));
  });

  it('updates a computed attribute', async () => {
    await resume('tagSpreadComputed', {});
    const link = () => document.querySelector('a.tag')!;
    expect(link().getAttribute('title')).toBe('a');
    click(document.querySelector('.set')!);
    await waitFor(() => expect(link().getAttribute('title')).toBe('b'));
    click(document.querySelector('.rename')!);
    await waitFor(() => expect(link().getAttribute('data-x')).toBe('b'));
    expect(link().hasAttribute('title')).toBe(false);
  });

  it('keeps a computed attribute when only the spread next to it changes', async () => {
    await resume('tagSpreadMixed', {});
    const el = () => document.querySelector('p.el')!;
    expect(el().getAttribute('data-x')).toBe('kept');
    click(document.querySelector('.set')!);
    await waitFor(() => expect(el().getAttribute('title')).toBe('b'));
    expect(el().getAttribute('data-x')).toBe('kept');
    expect(el().classList.contains('el')).toBe(true);
  });

  it('renames a computed attribute next to a spread', async () => {
    await resume('tagSpreadMixed', {});
    const el = () => document.querySelector('p.el')!;
    click(document.querySelector('.other')!);
    await waitFor(() => expect(el().getAttribute('data-y')).toBe('moved'));
    expect(el().hasAttribute('data-x')).toBe(false);
    expect(el().getAttribute('title')).toBe('a');
  });
});

describe('batching', () => {
  afterEach(() => {
    delete (globalThis as { __batching?: string[] }).__batching;
  });

  async function changesOf(selector: string, shown: string): Promise<number> {
    const element = document.querySelector(selector)!;
    let changes = 0;
    const watcher = new MutationObserver((records) => {
      changes += records.length;
    });
    watcher.observe(element, { childList: true, characterData: true, subtree: true });
    onTestFinished(() => watcher.disconnect());
    click(document.querySelector('.write, .pick')!);
    await waitFor(() => expect(text(selector)).toBe(shown));
    await new Promise((done) => setTimeout(done, 40));
    return changes + watcher.takeRecords().length;
  }

  it('writes the DOM once for two writes in a handler', async () => {
    await resume('batchingWrites', {});
    expect(await changesOf('.name', 'Ada Lovelace')).toBe(1);
  });

  it('writes the DOM once for two writes in a handler whose update code loads', async () => {
    await resume('batchingWait', {}, { all: 15 });
    expect(await changesOf('.name', 'Ada Lovelace')).toBe(1);
  });

  it('writes the DOM once for two writes in a function prop that a child calls', async () => {
    await resume('batchingCall', {}, { all: 15 });
    expect(await changesOf('.ab', '7:7')).toBe(1);
  });

  it('keeps the writes of a handler that throws, and the error reaches the #try', async () => {
    await resume('batchingHandlerThrows', {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    click(document.querySelector('.write')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Stop'));
    expect(text('.a')).toBe('1');
  });

  it('writes at once after an await, since each write is a pass of its own', async () => {
    await resume('batchingAwait', {});
    click(document.querySelector('.write')!);
    await waitFor(() => expect(text('.seen')).toBe('5'));
  });

  it('runs an effect that reads both once', async () => {
    await resume('batchingWrites', {});
    const log = () => (globalThis as { __batching?: string[] }).__batching ?? [];
    click(document.querySelector('.write')!);
    await waitFor(() => expect(text('.name')).toBe('Ada Lovelace'));
    expect(log()).not.toContain('Ada Hopper');
    expect(log().filter((entry) => entry === 'Ada Lovelace')).toHaveLength(1);
  });

  it('does not throw from a state between two writes', async () => {
    await resume('batchingThrow', {}, { all: 15 });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    click(document.querySelector('.write')!);
    await waitFor(() => expect(text('.item')).toBe('c'));
    expect(errors).not.toHaveBeenCalled();
  });

  it('flush() runs the waiting bindings at once', async () => {
    await resume('batchingFlush', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('.found')).toBe('yes'));
  });

  it('without flush() the bindings wait for the end of the handler', async () => {
    await resume('batchingFlush', {});
    click(document.querySelector('.lazy')!);
    await waitFor(() => expect(text('.found')).toBe('no'));
    expect(document.querySelector('.body')).not.toBeNull();
  });

  it('flush() sees the DOM when the update code loads at the same time as the handler', async () => {
    await resume('batchingFlush', {}, { all: 15 });
    click(document.querySelector('.open')!);
    await waitFor(() => expect(text('.found')).toBe('yes'));
  });

  it('reads a memo of a signal that the handler wrote', async () => {
    await resume('batchingMemo', {});
    click(document.querySelector('.write')!);
    await waitFor(() => expect(text('.seen')).toBe('4'));
    expect(text('.double')).toBe('4');
    expect(text('.count')).toBe('2');
  });

  it('computes a memo of two memos once, with both of them new, when a handler reads one', async () => {
    await resume('batchingPair', {});
    clearRuns();
    click(document.querySelector('.write')!);
    await waitFor(() => expect(text('.seen')).toBe('2'));
    expect(text('.sum')).toBe('2 2');
    expect(runsOf('m2')).toEqual(['m2 2 2']);
  });
});

describe('$gate', () => {
  it('takes the first value without the guard, and holds it while the guard fails', async () => {
    await resume('gateQuery', {});
    // The first value passes, though the guard would refuse it.
    expect(text('.query')).toBe('');
    clearRuns();
    click(document.querySelector('.a')!);
    await new Promise((done) => setTimeout(done, 20));
    expect(text('.query')).toBe('');
    expect(runsOf('query')).toEqual([]);
    click(document.querySelector('.abc')!);
    await waitFor(() => expect(text('.query')).toBe('abc'));
    expect(runsOf('query')).toEqual(['query abc']);
  });

  it('does not run its readers for a new array with the same items, after resume', async () => {
    await resume('gateQuery', {});
    expect(text('.items')).toBe('a,b');
    clearRuns();
    click(document.querySelector('.same')!);
    await new Promise((done) => setTimeout(done, 20));
    expect(runsOf('items')).toEqual([]);
    click(document.querySelector('.more')!);
    await waitFor(() => expect(text('.items')).toBe('a,b,c'));
    expect(runsOf('items')).toEqual(['items a,b,c']);
  });

  it('runs a guard that reads state and calls a function, for a memo that the browser renders', async () => {
    await resume('gateReads', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.value')).toBe('ab'));
    click(document.querySelector('.short')!);
    await new Promise((done) => setTimeout(done, 20));
    expect(text('.value')).toBe('ab');
    click(document.querySelector('.long')!);
    await waitFor(() => expect(text('.value')).toBe('cde'));
  });

  it('does not track the signals that only the guard reads', async () => {
    await resume('gateReads', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.value')).toBe('ab'));
    click(document.querySelector('.short')!);
    click(document.querySelector('.min')!);
    await new Promise((done) => setTimeout(done, 20));
    expect(text('.value')).toBe('ab');
  });

  it('throws into the nearest #try for a value that is a promise, on the server and in the browser', async () => {
    const server = await import(file('gatePromise.brm.ts'));
    const { html } = await renderParts(server.default, {});
    // The server hides the message of an error, and shows the #catch body.
    expect(html).toContain('class="caught"');
    expect(html).not.toContain('class="value"');
  });

  it('throws for a promise that an update gives', async () => {
    await resume('gatePromiseUpdate', {});
    expect(text('.value')).toBe('0');
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.caught')).toContain('The value of $gate is a promise'));
  });

  it('throws for a promise in a component that the browser renders', async () => {
    await resume('gatePromiseLate', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.caught')).toContain('The value of $gate is a promise'));
  });

  it('sends the error of a guard that throws to the nearest #try', async () => {
    await resume('gateThrow', {});
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.value')).toBe('1'));
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Guard 2'));
  });

  it('holds the error of a memo it reads, without its guard, and guards again after the memo recovers', async () => {
    await resume('gateMemoThrow', {}, {}, undefined, { dev: true });
    expect(text('.value')).toBe('0');
    clearRuns();
    // The memo throws: the gate holds its error, which reaches the #try around the read.
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: Inner 1'));
    expect(runsOf('guard')).toEqual([]);
    // After a held error, the next value passes without the guard. The #catch stays until reset.
    click(document.querySelector('.bump')!);
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(text('.value')).toBe('4'));
    expect(runsOf('guard')).toEqual([]);
    // The guard calls an import, which the update part of the gate imports.
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(text('.value')).toBe('6'));
    expect(runsOf('guard')).toEqual(['guard 4>6']);
  });

  it('throws the error of a memo it reads at the read, on the server', async () => {
    const server = await import(file('gateMemoThrow.brm.ts'));
    const { html } = await renderParts(server.default, { start: 1 });
    expect(html).toContain('class="caught"');
    expect(html).not.toContain('class="value"');
  });
});

describe('a handler waits for the module of', () => {
  type Waits = Record<string, number | 'fail'>;

  /** The id of the component of a fixture, to name its module. */
  const idOf = (prefix: string): string => [...modules.keys()].find((id) => id.startsWith(prefix))!;

  /**
   * Resumes a page whose modules load slowly. `update` holds the milliseconds that the module of a
   * component takes to load, by component ID prefix, or `fail` to reject it.
   */
  async function resumeParts(name: string, update: Waits): Promise<void> {
    const server = await import(file(`${name}.brm.ts`));
    const { html, state } = await renderParts(server.default, {}, {});
    show(html + state);
    loadedParts.length = 0;
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    stop = start({
      load: async (id) => {
        const wait = Object.entries(update).find(([prefix]) => id.startsWith(prefix))?.[1];
        if (wait === 'fail') {
          throw new Error('The chunk is gone');
        }
        if (typeof wait === 'number') {
          await new Promise((done) => setTimeout(done, wait));
        }
        return import(modules.get(id)!);
      },
    });
  }

  const log = (): string[] => (globalThis as { __handlerWait?: string[] }).__handlerWait ?? [];

  afterEach(() => {
    delete (globalThis as { __handlerWait?: string[] }).__handlerWait;
  });

  it('a rejected load reaches the #try and the effects run', async () => {
    await resumeParts('handlerWaitFail', { [idOf('HandlerWaitKid')]: 'fail' });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: The chunk is gone'));
    await waitFor(() => expect(log()).toContain('effect 1'));
  });

  it('a #try in the module of the failed chunk cannot render its #catch', async () => {
    // The #catch body is in the update code that failed, so the error is logged.
    await resumeParts('handlerWaitFail', { [idOf('HandlerWaitFail')]: 'fail' });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    await new Promise((done) => setTimeout(done, 50));
    expect(document.querySelector('.caught')).toBeNull();
    expect(String(errors.mock.calls[0]![0])).toBe('Error: The chunk is gone');
  });

  it('a signal of a block scope is written before the handler returns', async () => {
    await resumeParts('handlerWaitBlock', { [idOf('HandlerWaitBlock')]: 400 });
    click(document.querySelector('.b')!);
    await waitFor(() => expect(log()).toEqual(['dom 1']));
  });

  it('a rejected load of a write that joins a pass reaches onError', async () => {
    await resumeParts('handlerWaitJoin', { [idOf('HandlerWaitKid_')]: 'fail' });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(log()).toContain('effect 1'));
  });
});

describe('a prop write to a child whose code fails to load', () => {
  it('reaches the #catch of the #try and reports no unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (error: unknown): void => {
      unhandled.push(error);
    };
    process.on('unhandledRejection', onUnhandled);
    onTestFinished(() => {
      process.off('unhandledRejection', onUnhandled);
    });
    const server = await import(file('propLoadFail.brm.ts'));
    const { html, state } = await renderParts(server.default, {}, {});
    show(html + state);
    vi.resetModules();
    const { start } = await import('../src/runtime/loader.ts');
    // The code of the child is still loading when the parent writes its prop.
    let release!: () => void;
    const gate = new Promise<void>((done) => (release = done));
    stop = start({
      load: async (id) => {
        if (id.startsWith('PropLoadKid')) {
          await gate;
          throw new Error('The chunk is gone');
        }
        return import(modules.get(id)!);
      },
    });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    click(document.querySelector('.inc')!);
    await new Promise((done) => setTimeout(done, 50));
    release();
    await waitFor(() => expect(text('.caught')).toBe('Error: The chunk is gone'));
    await new Promise((done) => setTimeout(done, 50));
    expect(unhandled).toEqual([]);
  });
});

describe('functions used in children that render later', () => {
  it('defines a function used at the top and in children', async () => {
    await resume('handlerRefs', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.go')).not.toBeNull());
    click(document.querySelector('.go')!);
    await waitFor(() => expect(text('.n')).toBe('1'));
    click(document.querySelector('.top')!);
    await waitFor(() => expect(text('.n')).toBe('2'));
  });

  it('defines a function used in nested children', async () => {
    await resume('handlerRefsNested', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.one')).not.toBeNull());
    click(document.querySelectorAll('.toggle')[1]!);
    await waitFor(() => expect(document.querySelector('.two')).not.toBeNull());
    click(document.querySelector('.two')!);
    click(document.querySelector('.one')!);
    await waitFor(() => expect(text('.n')).toBe('2'));
  });

  it('defines a function used in a template that renders later', async () => {
    await resume('handlerRefsTemplate', {});
    click(document.querySelector('.tpl-add')!);
    await waitFor(() => expect(document.querySelector('.go')).not.toBeNull());
    click(document.querySelector('.go')!);
    await waitFor(() => expect(text('.n')).toBe('1'));
    click(document.querySelector('.top')!);
    await waitFor(() => expect(text('.n')).toBe('2'));
  });

  it('defines a function used in a template that a block renders later', async () => {
    await resume('handlerRefsSlot', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.go')).not.toBeNull());
    click(document.querySelector('.go')!);
    await waitFor(() => expect(text('.n')).toBe('1'));
    click(document.querySelector('.top')!);
    await waitFor(() => expect(text('.n')).toBe('2'));
  });

  it('defines a wrapper from brumate/events used in children that render later', async () => {
    await resume('handlerRefsPrevent', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('form')).not.toBeNull());
    document
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await waitFor(() => expect(text('.n')).toBe('1'));
  });

  for (const [name, used, selectors] of [
    ['handlerRefsProp', 'a function passed as a prop of a component in children', ['.cb', '.top']],
    ['handlerRefsPropOnce', 'a function passed as a prop, used once', ['.cb']],
    [
      'handlerRefsTemplateProp',
      'a function passed as a prop in a template that renders later',
      ['.cb', '.top'],
    ],
  ] as const) {
    it(`defines ${used}`, async () => {
      await resume(name, {});
      click(document.querySelector('.toggle')!);
      await waitFor(() => expect(document.querySelector('.cb')).not.toBeNull());
      for (const selector of selectors) {
        click(document.querySelector(selector)!);
      }
      await waitFor(() => expect(text('.n')).toBe(String(selectors.length)));
    });
  }
});

describe('await $memo in a component that the browser renders', () => {
  function userLoads(): UserLoad[] {
    return ((globalThis as { userLoads?: UserLoad[] }).userLoads ??= []);
  }

  /** The IDs of the user loads so far. */
  function loadedIds(): number[] {
    const ids: number[] = [];
    for (const load of userLoads()) {
      ids.push(load.id);
    }
    return ids;
  }

  /** The loads that settled. */
  const settled = new Set<UserLoad>();

  /** Settles the first load of a user that has not settled yet. */
  async function settleUser(id: number, error?: Error): Promise<void> {
    let found: UserLoad | undefined;
    for (const load of userLoads()) {
      if (load.id === id && !settled.has(load)) {
        found = load;
        break;
      }
    }
    settled.add(found!);
    if (error) {
      found!.fail(error);
    } else {
      found!.done({ name: `ada${id}` });
    }
    await new Promise((done) => setTimeout(done, 0));
  }

  function users(): string[] {
    const shown: string[] = [];
    for (const user of document.querySelectorAll('.user')) {
      shown.push(user.textContent!);
    }
    return shown;
  }

  /** The page without its state records, to compare the markup before and after a wait. */
  function markup(): string {
    return document.body.innerHTML.replace(/<script[\s\S]*?<\/script>/g, '');
  }

  afterEach(() => {
    userLoads().length = 0;
    settled.clear();
    clearRuns();
  });

  it('waits for the memo, runs the code before it once and loads once', async () => {
    await resume('waitHost', {});
    clearRuns();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    // The root boundary: the old branch stays until the new one settles.
    expect(document.querySelector('.sib')).toBeNull();
    expect(document.querySelector('.old')).not.toBeNull();
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ADA1 0']));
    expect(document.querySelector('.sib')).not.toBeNull();
    expect(runsOf('before')).toEqual(['before 1']);
    // The refresh after the insert takes the settled value, so the memo does not load again.
    await new Promise((done) => setTimeout(done, 20));
    expect(loadedIds()).toEqual([1]);
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(users()).toEqual(['ada1 ADA1 1']));
    expect(loadedIds()).toEqual([1]);
  });

  it('writes the markup of a constant awaited memo after the wait, and holds only other memos', async () => {
    await resume('waitConstHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([5]));
    await settleUser(5);
    await waitFor(() => expect(loadedIds()).toEqual([5, 6]));
    // The block holds the body until the other memo settles too.
    expect(document.querySelector('.user')).toBeNull();
    await settleUser(6);
    await waitFor(() => expect(users()).toEqual(['ada5 ada6 0']));
    expect(document.querySelector('.named')?.textContent).toBe('ada5');
    expect(document.querySelector('.user')!.getAttribute('title')).toBe('ada6');
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(users()).toEqual(['ada5 ada6 1']));
    expect(loadedIds()).toEqual([5, 6]);
    // Only the memo that the rest does not wait for holds writes back.
    const render = readFileSync(join(output, 'WaitConst.brm.render.ts'), 'utf8');
    expect(render).toContain('$$b.fillSettled($$s1, [other], (other) =>');
    expect(render).not.toContain('[user], (user)');
  });

  it('runs the $client callbacks of a body that waits once the body is in the page', async () => {
    await resume('awaitCallbackHost', {});
    clearRuns();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    // One memo settled: the body is held, so no callback ran.
    await settleUser(1);
    await new Promise((done) => setTimeout(done, 20));
    expect(users()).toEqual([]);
    expect(runsOf('callback')).toEqual([]);
    await settleUser(2);
    await waitFor(() => expect(users()).toEqual(['ada1', 'ada2']));
    await waitFor(() => expect(runsOf('callback')).toEqual(['callback ada1', 'callback ada2']));
  });

  it('runs no $client callback for a body that the block dropped while it waited', async () => {
    await resume('awaitCallbackHost', {});
    clearRuns();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    click(document.querySelector('.toggle')!);
    await settleUser(1);
    await new Promise((done) => setTimeout(done, 20));
    await settleUser(2);
    await new Promise((done) => setTimeout(done, 20));
    expect(users()).toEqual([]);
    expect(runsOf('callback')).toEqual([]);
    expect(runsOf('cleanup')).toEqual([]);
  });

  it('renders with a prop that changed during the wait', async () => {
    await resume('waitHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    // The first load is out of date, so the rest waits for the newer one.
    await settleUser(1);
    expect(users()).toEqual([]);
    await settleUser(2);
    await waitFor(() => expect(users()).toEqual(['ada2 ADA2 0']));
    expect(loadedIds()).toEqual([1, 2]);
    // An update after the wait reaches the memo.
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2, 3]));
    await settleUser(3);
    await waitFor(() => expect(users()).toEqual(['ada3 ADA3 0']));
  });

  it('leaves no markup when the block switches back during the wait', async () => {
    await resume('waitHost', {});
    const before = markup();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.old')).not.toBeNull());
    expect(markup()).toBe(before);
    await settleUser(1);
    expect(markup()).toBe(before);
    expect(users()).toEqual([]);
    // Opened again, it renders one user.
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 1]));
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ADA1 0']));
    await new Promise((done) => setTimeout(done, 20));
    expect(users()).toEqual(['ada1 ADA1 0']);
  });

  it('closes a block that the rest filled, with all its markup', async () => {
    await resume('waitHost', {});
    const before = markup();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ADA1 0']));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.old')).not.toBeNull());
    expect(markup()).toBe(before);
  });

  it('keeps the rows of a list in order while each waits', async () => {
    await resume('waitRows', {});
    click(document.querySelector('.add')!);
    click(document.querySelector('.add')!);
    await waitFor(() => expect(loadedIds()).toEqual([3, 4]));
    await settleUser(4);
    await waitFor(() => expect(users()).toEqual(['ada4 ADA4 0']));
    await settleUser(3);
    await waitFor(() => expect(users()).toEqual(['ada3 ADA3 0', 'ada4 ADA4 0']));
    click(document.querySelectorAll('.inc')[1]!);
    await waitFor(() => expect(users()).toEqual(['ada3 ADA3 0', 'ada4 ADA4 1']));
    expect(loadedIds()).toEqual([3, 4]);
  });

  it('reports a rejected load and a throw of the rest to fail', async () => {
    const errors: unknown[] = [];
    function onError(event: Event): void {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    }
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resume('waitErrors', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    await settleUser(1, new Error('No user 1'));
    await waitFor(() => expect(errors).toHaveLength(1));
    expect(String(errors[0])).toBe('Error: No user 1');
    await settleUser(2);
    await waitFor(() => expect(errors).toHaveLength(2));
    expect(errors[1]).toBeInstanceOf(TypeError);
    expect(document.querySelector('.user')).toBeNull();
    expect(document.querySelector('.broken')).toBeNull();
  });

  it('shows a newer load that settles while the first one hangs', async () => {
    await resume('waitHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    await settleUser(2);
    await waitFor(() => expect(users()).toEqual(['ada2 ADA2 0']));
    // The first load settles late, and changes nothing.
    await settleUser(1);
    expect(users()).toEqual(['ada2 ADA2 0']);
  });

  it('handles the rejection of an async memo declared before the await', async () => {
    const unhandled: unknown[] = [];
    function onUnhandled(reason: unknown): void {
      unhandled.push(reason);
    }
    process.on('unhandledRejection', onUnhandled);
    onTestFinished(() => {
      process.off('unhandledRejection', onUnhandled);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resume('waitSideHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([101, 1]));
    await settleUser(101, new Error('side failed'));
    await new Promise((done) => setTimeout(done, 50));
    expect(unhandled).toEqual([]);
  });

  it('opens, closes and opens again during the wait, and shows one user', async () => {
    await resume('waitHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    click(document.querySelector('.toggle')!);
    click(document.querySelector('.toggle')!);
    // The block takes back the body that it holds, which does not load again.
    await new Promise((done) => setTimeout(done, 20));
    expect(loadedIds()).toEqual([1]);
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ADA1 0']));
    expect(document.querySelectorAll('.sib')).toHaveLength(1);
  });

  it('runs a function declared before the await that reads the awaited memo', async () => {
    const errors: unknown[] = [];
    function onError(event: Event): void {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    }
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resume('waitLabelHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1!']));
    expect(errors).toEqual([]);
  });

  it('keeps a promise prop a plain promise after the wait', async () => {
    const reads = ((globalThis as { reads?: unknown[][] }).reads = []);
    await resume('waitPromiseHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1']));
    // The promise of the prop settles after 10 ms.
    await new Promise((done) => setTimeout(done, 40));
    click(document.querySelector('.then')!);
    await waitFor(() => expect(reads).toEqual([['then', 'Ada']]));
  });

  it('assigns destructured names and closures across two awaits', async () => {
    const errors: unknown[] = [];
    function onError(event: Event): void {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    }
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('waitDestrHost', {});
    click(document.querySelector('.toggle')!);
    // The two loads start together, before the first await.
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    await settleUser(1);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    // The prop changes during the second wait, so both memos load again.
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2, 2, 3]));
    await settleUser(2);
    await settleUser(2);
    await settleUser(3);
    await waitFor(() => expect(users()).toEqual(['ada2 ada3 AC2 0']));
    await new Promise((done) => setTimeout(done, 20));
    expect(loadedIds()).toEqual([1, 2, 2, 3]);
    expect(errors).toEqual([]);
  });

  it('shows the value of each of two awaited memos that no update reads', async () => {
    await resume('waitTwoConstHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([21, 22]));
    await settleUser(21);
    await settleUser(22);
    await waitFor(() => expect(users()).toEqual(['ada21 ada22']));
  });

  it('shows the value of each of two memos that the markup awaits and no update reads', async () => {
    await resume('waitTwoMarkupHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([31, 32]));
    await settleUser(31);
    await settleUser(32);
    await waitFor(() => expect(users()).toEqual(['ada31 ada32']));
  });

  it('gives a memo that awaits the value of an earlier memo it reads', async () => {
    const errors: unknown[] = [];
    function onError(event: Event): void {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    }
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('readAwaitedMemoHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([41]));
    await settleUser(41);
    await waitFor(() => expect(loadedIds()).toEqual([41, 42]));
    await settleUser(42);
    await waitFor(() => expect(users()).toEqual(['ada41 ada42']));
    expect(errors).toEqual([]);
  });

  it('gives a memo that awaits the value of an earlier memo it reads in a callback', async () => {
    const errors: unknown[] = [];
    function onError(event: Event): void {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    }
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('readAwaitedMemoNestedHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([51]));
    await settleUser(51);
    await waitFor(() => expect(loadedIds()).toEqual([51, 52]));
    await settleUser(52);
    await waitFor(() => expect(users()).toEqual(['ada51 ada52']));
    expect(errors).toEqual([]);
  });

  it('gives a memo without await the value of an earlier awaited memo it reads', async () => {
    const errors: unknown[] = [];
    function onError(event: Event): void {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    }
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('readAwaitedMemoPlainHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([61]));
    await settleUser(61);
    await waitFor(() => expect(users()).toEqual(['ADA61']));
    expect(errors).toEqual([]);
  });

  it('lets a function declared before the await use a name declared after it', async () => {
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener('error', onError);
    await resume('waitHoistedHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([41]));
    await settleUser(41);
    await waitFor(() => expect(users()).toEqual(['ada41 5']));
    window.removeEventListener('error', onError);
    expect(errors).toEqual([]);
  });

  it('moves a function that uses a moved function and a name of a later await', async () => {
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener('error', onError);
    await resume('waitHoistedTwoHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toContain(51));
    await settleUser(51);
    await waitFor(() => expect(loadedIds()).toContain(52));
    await settleUser(52);
    await waitFor(() => expect(users()).toEqual(['ada51 ada52 1 7']));
    window.removeEventListener('error', onError);
    expect(errors).toEqual([]);
  });

  it('moves an arrow function declared before the await that uses a name declared after it', async () => {
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener('error', onError);
    await resume('waitHoistedArrowHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([61]));
    await settleUser(61);
    await waitFor(() => expect(users()).toEqual(['ada61 1']));
    window.removeEventListener('error', onError);
    expect(errors).toEqual([]);
  });

  it('keeps a function in place when a parameter shadows a name declared after the await', async () => {
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener('error', onError);
    await resume('waitHoistedShadowHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([71]));
    await settleUser(71);
    await waitFor(() => expect(users()).toEqual(['ada71 8 0']));
    window.removeEventListener('error', onError);
    expect(errors).toEqual([]);
  });

  it.fails('moves a variable function that code before the await reads (known gap)', async () => {
    const errors: unknown[] = [];
    const onError = (event: ErrorEvent) => errors.push(event.error);
    window.addEventListener('error', onError);
    await resume('waitHoistedEarlyHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([81]));
    await settleUser(81);
    await waitFor(() => expect(users()).toEqual(['ada81 1']));
    window.removeEventListener('error', onError);
    expect(errors).toEqual([]);
  });

  it('loads an async memo before the await once when it settles first', async () => {
    await resume('waitSideHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([101, 1]));
    await settleUser(101);
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ada101']));
    await new Promise((done) => setTimeout(done, 20));
    expect(loadedIds()).toEqual([101, 1]);
    expect(users()).toEqual(['ada1 ada101']);
  });

  it('does not keep the owner of a component that threw before it made its scope', async () => {
    await resume('waitHost', {});
    const { component } = await import('../src/runtime/client/components.ts');
    const { createScope, resolveScope } = await import('../src/runtime/client/scopes.ts');
    const parent = resolveScope(createScope(1))!;
    const failure = new Error('before createScope');
    expect(() =>
      component(
        () => {
          throw failure;
        },
        {},
        undefined,
        parent,
      ),
    ).toThrow(failure);
    // The next component with a module is not owned by the parent of the one that threw.
    const next = resolveScope(createScope(1, undefined, 'Next'))!;
    expect(next.o).toBeUndefined();
    expect(parent.owned).toBeUndefined();
    // A component that does not throw still gives its owner to its own scope.
    const child = component(
      () => {
        createScope(1, undefined, 'Child');
        return '';
      },
      {},
      undefined,
      parent,
    );
    expect(child).toBeDefined();
    expect(parent.owned?.size).toBe(1);
  });

  // Contract tests of client-pending-boundary.
  describe('a boundary', () => {
    it('counts the waits of its body, holds its work, and runs done at 0', async () => {
      await resume('waitHost', {});
      // The modules that the loader of the page uses.
      const { bound, give } = await import('../src/runtime/client/waits.ts');
      const { createScope, afterInsert } = await import('../src/runtime/client/scopes.ts');
      const { rendered } = await import('../src/runtime/client/blocks.ts');
      const { insertHTML } = await import('../src/runtime/client/insert.ts');
      const { default: WaitUser } = await import(file('WaitUser.brm.render.ts'));
      const calls: string[] = [];
      const [out, own] = bound(() => {
        createScope(5);
        afterInsert.push(() => calls.push('after'));
        const body = document.createDocumentFragment();
        body.append(WaitUser({ id: 7 }), WaitUser({ id: 8 }));
        return body;
      });
      expect(own?.n).toBe(2);
      // The work of the body waits with it.
      expect(rendered).toEqual([]);
      expect(afterInsert).toEqual([]);
      expect(own!.w![0]).toHaveLength(1);
      expect(own!.w![1]).toHaveLength(1);
      let done = 0;
      own!.done = () => {
        done++;
        give(own!);
        insertHTML({ parent: document.body }, out);
      };
      // Another insert does not take the held work.
      insertHTML({ parent: document.body }, '<p class="other"></p>');
      expect(calls).toEqual([]);
      await settleUser(7);
      expect(own!.n).toBe(1);
      expect(done).toBe(0);
      expect(calls).toEqual([]);
      await settleUser(8);
      expect(done).toBe(1);
      expect(calls).toEqual(['after']);
      expect(users()).toEqual(['ada7 ADA7 0', 'ada8 ADA8 0']);
      // The scopes of the rests went in with the body, so their handlers work.
      click(document.querySelectorAll('.inc')[1]!);
      await waitFor(() => expect(users()).toEqual(['ada7 ADA7 0', 'ada8 ADA8 1']));
    });

    /** Renders two waiting users in a boundary, and returns it with the body. */
    async function boundUsers(): Promise<{
      own: Boundary;
      body: DocumentFragment;
    }> {
      const { bound } = await import('../src/runtime/client/waits.ts');
      const { default: WaitUser } = await import(file('WaitUser.brm.render.ts'));
      const body = document.createDocumentFragment();
      const [, own] = bound(() => {
        body.append(WaitUser({ id: 7 }), WaitUser({ id: 8 }));
        return body;
      });
      return { own: own!, body };
    }

    it('counts down a wait whose scope goes while the body is held', async () => {
      await resume('waitHost', {});
      const { destroy } = await import('../src/runtime/client/scopes.ts');
      const { scopes } = await import('../src/runtime/client/state.ts');
      const { own, body } = await boundUsers();
      let done = 0;
      own.done = () => {
        done++;
      };
      // The first wait's scope goes, as when an update closes the block around it.
      let id = 0;
      for (const node of body.childNodes) {
        const match = node.nodeType === 8 ? /^l(-?\d+):w$/.exec((node as Comment).data) : null;
        if (match) {
          id = Number(match[1]);
          break;
        }
      }
      destroy(scopes.get(id)!);
      expect(own.n).toBe(1);
      await settleUser(7);
      await settleUser(8);
      expect(own.n).toBe(0);
      expect(done).toBe(1);
    });

    it('runs the updates that a held body missed when it enters the page', async () => {
      await resume('waitHeldHost', {});
      const { bound, give } = await import('../src/runtime/client/waits.ts');
      const { scopes } = await import('../src/runtime/client/state.ts');
      const { set } = await import('../src/runtime/client/updates.ts');
      const { insertHTML } = await import('../src/runtime/client/insert.ts');
      const { default: WaitUser } = await import(file('WaitUser.brm.render.ts'));
      const { default: WaitHeldInner } = await import(file('WaitHeldInner.brm.render.ts'));
      const before = new Set(scopes.keys());
      const body = document.createDocumentFragment();
      const [, own] = bound(() => {
        body.append(WaitUser({ id: 7 }), WaitHeldInner({}));
        return body;
      });
      expect(own!.n).toBe(1);
      own!.done = () => {
        give(own!);
        insertHTML({ parent: document.body }, body);
      };
      // The code of the components loads, so the write below updates at once, while the body is
      // not in the page.
      await new Promise((done) => setTimeout(done, 20));
      // The `#if` of the inner component opens while the body is held.
      let inner: Scope | undefined;
      for (const [id, scope] of scopes) {
        if (!before.has(id) && scope.s.length === 1 && scope.s[0] === false) {
          inner = scope;
        }
      }
      set(inner!, 0, true);
      await settleUser(7);
      await waitFor(() => expect(loadedIds()).toEqual([7, 9]));
      await settleUser(9);
      await waitFor(() => expect(users()).toEqual(['ada7 ADA7 0', 'ada9 ADA9 0']));
    });

    it('holds only the work that a nested body adds', async () => {
      await resume('waitHost', {});
      const { bound } = await import('../src/runtime/client/waits.ts');
      const { createScope } = await import('../src/runtime/client/scopes.ts');
      const { scopes } = await import('../src/runtime/client/state.ts');
      const { default: WaitUser } = await import(file('WaitUser.brm.render.ts'));
      let early = 0;
      let inner: Boundary | undefined;
      const [, outer] = bound(() => {
        const body = document.createDocumentFragment();
        early = createScope(5);
        body.append(WaitUser({ id: 7 }));
        const [nested, own] = bound(() => WaitUser({ id: 8 }));
        inner = own;
        body.append(nested);
        return body;
      });
      expect(outer!.n).toBe(1);
      expect(inner!.n).toBe(1);
      expect(inner!.w![0]).not.toContain(scopes.get(early));
      expect(outer!.w![0]).toContain(scopes.get(early));
    });

    it('counts each wait down once when it settles, fails and goes', async () => {
      await resume('waitHost', {});
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { destroy } = await import('../src/runtime/client/scopes.ts');
      const { scopes, waiters } = await import('../src/runtime/client/state.ts');
      const { bound } = await import('../src/runtime/client/waits.ts');
      const { default: WaitUser } = await import(file('WaitUser.brm.render.ts'));
      const before = new Set(scopes.keys());
      const checks = waiters.size;
      const [, own] = bound(() => {
        const body = document.createDocumentFragment();
        body.append(WaitUser({ id: 7 }), WaitUser({ id: 8 }), WaitUser({ id: 6 }));
        return body;
      });
      let done = 0;
      own!.done = () => {
        done++;
      };
      await settleUser(7);
      await settleUser(8, new Error('No user 8'));
      expect(own!.n).toBe(1);
      for (const [id, scope] of scopes) {
        if (!before.has(id)) {
          destroy(scope);
        }
      }
      expect(own!.n).toBe(0);
      await settleUser(6);
      expect(done).toBe(1);
      expect(waiters.size).toBe(checks);
    });

    it('calls f for a wait that fails, or counts it down without f', async () => {
      await resume('waitHost', {});
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const failed: unknown[] = [];
      const first = await boundUsers();
      first.own.f = (error) => failed.push(error);
      await settleUser(7, new Error('No user 7'));
      expect(String(failed[0])).toBe('Error: No user 7');
      expect(first.own.n).toBe(2);
      userLoads().length = 0;
      // Without f, the failed wait counts down, so the body shows with an empty range.
      const second = await boundUsers();
      let done = 0;
      second.own.done = () => {
        done++;
      };
      await settleUser(7, new Error('No user 7'));
      await settleUser(8);
      expect(done).toBe(1);
    });

    /** Holds two components in a boundary that inserts its body into the page when it is done. */
    async function heldBody(parts: () => Node[]): Promise<Boundary> {
      const { bound, give } = await import('../src/runtime/client/waits.ts');
      const { insertHTML } = await import('../src/runtime/client/insert.ts');
      const body = document.createDocumentFragment();
      const [, own] = bound(() => {
        body.append(...parts());
        return body;
      });
      own!.done = () => {
        give(own!);
        insertHTML({ parent: document.body }, body);
      };
      return own!;
    }

    it('loads an async memo of a held body once when it settles during the hold', async () => {
      await resume('waitSideHeldHost', {});
      const { default: WaitUser } = await import(file('WaitUser.brm.render.ts'));
      const { default: WaitSide } = await import(file('WaitSide.brm.render.ts'));
      await heldBody(() => [WaitUser({ id: 7 }), WaitSide({ id: 1 })]);
      await new Promise((done) => setTimeout(done, 20));
      await settleUser(101);
      await settleUser(1);
      await settleUser(7);
      await waitFor(() => expect(users()).toEqual(['ada7 ADA7 0', 'ada1 ada101']));
      await new Promise((done) => setTimeout(done, 20));
      expect(loadedIds()).toEqual([7, 101, 1]);
    });

    for (const order of ['after', 'before'] as const) {
      it(`gives a nested body's work to the held outer body, with a write ${order} it settles`, async () => {
        await resume('waitHeldHost', {});
        const { bound, give } = await import('../src/runtime/client/waits.ts');
        const { insertHTML } = await import('../src/runtime/client/insert.ts');
        const { scopes } = await import('../src/runtime/client/state.ts');
        const { set } = await import('../src/runtime/client/updates.ts');
        const { default: WaitUser } = await import(file('WaitUser.brm.render.ts'));
        const { default: WaitHeldInner } = await import(file('WaitHeldInner.brm.render.ts'));
        const before = new Set(scopes.keys());
        const body = document.createDocumentFragment();
        const end = document.createComment('end');
        const innerBody = document.createDocumentFragment();
        let inner: Boundary | undefined;
        const [, outer] = bound(() => {
          body.append(WaitUser({ id: 7 }), end);
          [, inner] = bound(() => {
            innerBody.append(WaitUser({ id: 8 }), WaitHeldInner({}));
            return innerBody;
          });
          return body;
        });
        inner!.done = () => {
          give(inner!);
          insertHTML(end, innerBody);
        };
        outer!.done = () => {
          give(outer!);
          insertHTML({ parent: document.body }, body);
        };
        await new Promise((done) => setTimeout(done, 20));
        let held: Scope | undefined;
        for (const [id, scope] of scopes) {
          if (!before.has(id) && scope.s.length === 1 && scope.s[0] === false) {
            held = scope;
          }
        }
        if (order === 'before') {
          set(held!, 0, true);
        }
        await settleUser(8);
        if (order === 'after') {
          set(held!, 0, true);
        }
        await settleUser(7);
        await waitFor(() => expect(loadedIds()).toEqual([7, 8, 9]));
        await settleUser(9);
        await waitFor(() => expect(users()).toEqual(['ada7 ADA7 0', 'ada8 ADA8 0', 'ada9 ADA9 0']));
      });
    }

    it('counts the held writes of cloned markup in the boundary', async () => {
      await resume('waitHost', {});
      const { bound, fillSettled } = await import('../src/runtime/client/waits.ts');
      const { createScope, destroy } = await import('../src/runtime/client/scopes.ts');
      const { configure, scopes } = await import('../src/runtime/client/state.ts');
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      // The rejection goes to `fail`, which reads the options of the page.
      configure({} as CoreOptions);
      const scope = createScope(5);
      const closed = createScope(6);
      const written: unknown[] = [];
      let settle: ((value: string) => void) | undefined;
      let reject: ((error: Error) => void) | undefined;
      let late: ((value: string) => void) | undefined;
      const [, own] = bound(() => {
        fillSettled(scope, ['now'], (value) => written.push(value));
        fillSettled(scope, [new Promise<string>((done) => (settle = done)), 'b'], (a, b) =>
          written.push(`${String(a)}${String(b)}`),
        );
        fillSettled(scope, [new Promise<string>((_, fail) => (reject = fail))], () => {});
        fillSettled(closed, [new Promise<string>((done) => (late = done))], (value) =>
          written.push(value),
        );
        return '';
      });
      // A value that is not a promise is written at once and does not count.
      expect(written).toEqual(['now']);
      expect(own!.n).toBe(3);
      const failed: unknown[] = [];
      let ended = 0;
      own!.f = (error) => {
        failed.push(error);
        own!.n--;
      };
      own!.done = () => {
        ended++;
      };
      settle!('a');
      await new Promise((done) => setTimeout(done, 0));
      expect(written).toEqual(['now', 'ab']);
      expect(own!.n).toBe(2);
      reject!(new Error('held failed'));
      await new Promise((done) => setTimeout(done, 0));
      expect(failed.map(String)).toEqual(['Error: held failed']);
      // A scope that goes during the wait counts down without a write.
      destroy(scopes.get(closed)!);
      late!('gone');
      await new Promise((done) => setTimeout(done, 0));
      expect(written).toEqual(['now', 'ab']);
      expect(own!.n).toBe(0);
      expect(ended).toBe(1);
    });

    it('counts down a held write that throws, and each wait of a rejection reported once', async () => {
      await resume('waitHost', {});
      const { bound, fillSettled } = await import('../src/runtime/client/waits.ts');
      const { createScope } = await import('../src/runtime/client/scopes.ts');
      const { configure } = await import('../src/runtime/client/state.ts');
      const errors: unknown[] = [];
      configure({
        onError: (error: unknown) => {
          errors.push(error);
        },
      } as unknown as CoreOptions);
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => logged.mockRestore());
      const thrown: unknown[] = [];
      function onUnhandled(reason: unknown): void {
        thrown.push(reason);
      }
      process.on('unhandledRejection', onUnhandled);
      onTestFinished(() => {
        process.off('unhandledRejection', onUnhandled);
      });
      const scope = createScope(5);
      const failure = new Error('shared');
      const rejected = Promise.reject(failure);
      const [, own] = bound(() => {
        fillSettled(scope, [Promise.resolve('x')], () => {
          throw new Error('write failed');
        });
        fillSettled(scope, [rejected], () => {});
        fillSettled(scope, [rejected], () => {});
        return '';
      });
      expect(own!.n).toBe(3);
      const faults: unknown[] = [];
      own!.f = (error) => {
        faults.push(error);
        own!.n--;
      };
      await new Promise((done) => setTimeout(done, 20));
      // The rejection reaches the page once, and both of its waits count down.
      expect(errors).toEqual([failure]);
      expect(faults).toEqual([failure, failure]);
      expect(own!.n).toBe(0);
      expect(thrown.map(String)).toEqual(['Error: write failed']);
    });

    it('returns no boundary for a body that does not wait', async () => {
      await resume('waitHost', {});
      const { bound } = await import('../src/runtime/client/waits.ts');
      const [out, own] = bound(() => '<p>now</p>');
      expect(out).toBe('<p>now</p>');
      expect(own).toBeUndefined();
    });
  });
});

describe('a memo that nothing reads, in a browser render', () => {
  const counts = globalThis as { failRuns?: number };

  /** Collects the unhandled rejections of the test. */
  function watchUnhandled(): unknown[] {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    onTestFinished(() => {
      process.off('unhandledRejection', onUnhandled);
    });
    return unhandled;
  }

  const hosts = [
    ['unreadMemoHost', 'is not read'],
    ['primitiveAwaitUnreadHost', 'gives a string with `await` inside and is not read'],
    [
      'awaitFieldHost',
      'is read only in another memo that nothing reads, `$memo((await side).length)`',
    ],
    [
      'awaitSumHost',
      'is awaited only at the start of a memo that nothing reads, `$memo(await side + 1)`',
    ],
    [
      'awaitMemoHost',
      'is awaited only as the whole value of a memo that nothing reads, `$memo(await side)`',
    ],
  ] as const;
  for (const [host, what] of hosts) {
    it(`does not run when it ${what}`, async () => {
      const unhandled = watchUnhandled();
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      counts.failRuns = 0;
      await resume(host, {});
      click(document.querySelector('.show')!);
      await waitFor(() => expect(document.querySelector('.kid')).not.toBeNull());
      await new Promise((done) => setTimeout(done, 40));
      expect(counts.failRuns).toBe(0);
      expect(errors).not.toHaveBeenCalled();
      expect(unhandled.map(String)).toEqual([]);
    });
  }

  for (const page of ['unreadMemoTry', 'primitiveAwaitUnreadTry']) {
    it(`${page}: does not run inside a #try, which shows its body`, async () => {
      counts.failRuns = 0;
      await resume(page, {});
      click(document.querySelector('.show')!);
      await waitFor(() => expect(document.querySelector('.kid')).not.toBeNull());
      await new Promise((done) => setTimeout(done, 40));
      expect(counts.failRuns).toBe(0);
      expect(document.querySelector('.caught')).toBeNull();
    });
  }
});

describe('the errors of memos in a browser render', () => {
  it('shows the error of the memo that the markup reads first', async () => {
    await resume('orderTry', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelector('.caught')).not.toBeNull());
    expect(text('.caught')).toBe('Error: Err B');
  });

  it('shows the error of a child component that renders before the read of a memo', async () => {
    await resume('childFirstTry', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelector('.caught')).not.toBeNull());
    expect(text('.caught')).toBe('Error: Err child');
  });

  it('holds the error of a memo that converts a BigInt until it is read', async () => {
    await resume('convertTry', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelector('.kid')).not.toBeNull());
    expect(document.querySelector('.caught')).toBeNull();
  });
});

describe('a memo that cannot hold a value, in a browser render', () => {
  it('keeps its error until a read, for a bare binary, array or template expression', async () => {
    await resume('bigMemoTry', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(document.querySelector('.kid')).not.toBeNull());
    expect(document.querySelector('.caught')).toBeNull();
    // The read of the memo throws the error that it holds, to the #catch.
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    click(document.querySelector('.read')!);
    await waitFor(() => expect(text('.caught')).toContain('Cannot mix BigInt'));
  });

  it('renders the child on the server too', async () => {
    const server = await import(file('bigMemoTry.brm.ts'));
    const { html } = await renderParts(server.default, { shown: true }, { dev: true });
    expect(html).toContain('class="kid"');
    expect(html).not.toContain('class="caught"');
  });
});

describe('a #try around a child component', () => {
  const fixtures = [
    'tryAroundChildSibling',
    'tryAroundChild',
    'tryAroundGrandchild',
    'tryAroundChildIf',
    'tryAroundChildFor',
  ];
  const errors = [
    { button: '.boom', message: 'Error: kid threw', what: 'a handler that throws' },
    { button: '.later', message: 'Error: kid threw later', what: 'an async handler that rejects' },
    { button: '.bump', message: 'Error: kid effect 1', what: 'an effect that throws' },
  ];
  for (const fixture of fixtures) {
    for (const { button, message, what } of errors) {
      it(`${fixture}: catches ${what} in the child`, async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
        onTestFinished(() => logged.mockRestore());
        await resume(fixture, {});
        click(document.querySelector(button)!);
        await waitFor(() => expect(text('.caught')).toBe(message));
        expect(document.querySelector('.boom')).toBeNull();
        expect(logged).not.toHaveBeenCalled();
      });
    }
  }
});

describe('two errors of one #try body at once', () => {
  for (const [what, fixture, first] of [
    ['two effects of the body throw', 'tryTwoEffects', 'Error: first 1'],
    ['two rows of a #for throw', 'tryTwoRows', 'Error: row 1 1'],
  ]) {
    it(`shows the #catch body once with the first error when ${what} in one update`, async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => logged.mockRestore());
      const unhandled = vi.fn<() => void>();
      window.addEventListener('brumate:error', unhandled);
      onTestFinished(() => window.removeEventListener('brumate:error', unhandled));
      await resume(fixture!, {});
      click(document.querySelector('.bump')!);
      await waitFor(() => expect(document.querySelector('.caught')).not.toBeNull());
      // The second error must not render the `#catch` again.
      await new Promise((done) => setTimeout(done, 30));
      const caught: string[] = [];
      for (const node of document.querySelectorAll('.caught')) {
        caught.push(node.textContent!);
      }
      expect(caught).toEqual([first]);
      expect(unhandled).not.toHaveBeenCalled();
      expect(logged).not.toHaveBeenCalled();
    });
  }
});

describe('a #try around a #template', () => {
  // The control holds the same markup without the template.
  const fixtures = [
    'tryTemplateControl',
    'tryTemplateInside',
    'tryTemplateOutside',
    'tryTemplateChild',
  ];
  const errors = [
    { button: '.boom', message: 'Error: kid threw', what: 'a handler that throws' },
    { button: '.later', message: 'Error: kid threw later', what: 'an async handler that rejects' },
    { button: '.bump', message: 'Error: kid effect 1', what: 'an effect that throws' },
  ];
  // The plain fixture holds only the button with the throwing handler.
  const cases = [
    { fixture: 'tryTemplatePlain', ...errors[0]! },
    { fixture: 'tryTemplateInsidePlain', ...errors[0]! },
  ];
  for (const fixture of fixtures) {
    for (const error of errors) {
      cases.push({ fixture, ...error });
    }
  }
  for (const { fixture, button, message, what } of cases) {
    it(`${fixture}: catches ${what} in the template`, async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => logged.mockRestore());
      await resume(fixture, {});
      click(document.querySelector(button)!);
      await waitFor(() => expect(text('.caught')).toBe(message));
      expect(document.querySelector('.boom')).toBeNull();
      expect(logged).not.toHaveBeenCalled();
    });
  }

  // The render module is what the browser runs for a block that changes, so it imports the
  // component that only a template renders.
  for (const fixture of [
    'tryTemplateChild',
    'templateKidTop',
    'templateKidIf',
    'templateKidKey',
    'templateKidFor',
    'templateKidLoading',
    'templateKidSwitch',
  ]) {
    it(`${fixture}: renders a component used only in a template in the browser`, async () => {
      vi.resetModules();
      const render = await import(file(`${fixture}.brm.render.ts`));
      const out = render.default({});
      // A #try renders its body through a place that the core fills.
      const b = await import('brumate/client');
      const host = document.createElement('div');
      const at = document.createComment('');
      host.append(at);
      b.place(at, out);
      expect(host.querySelector('.boom')).not.toBeNull();
    });
  }

  it('does not catch the error of a call of the template outside it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => logged.mockRestore());
    await resume('tryTemplateTwice', {});
    click(document.querySelector('.outside')!);
    await waitFor(() => expect(logged).toHaveBeenCalledTimes(1));
    expect(String(logged.mock.calls[0]![0])).toBe('Error: outside threw');
    expect(document.querySelector('.caught')).toBeNull();
  });

  // Each case names the `#catch` that renders.
  const nearest = [
    {
      fixture: 'tryTemplateInnerTry',
      button: '.boom',
      shows: '.inner',
      what: 'a #try in the template',
    },
    {
      fixture: 'tryTemplateRecursive',
      button: '.boom0',
      shows: '.caught',
      what: 'a template that calls itself',
    },
    {
      fixture: 'tryTemplateRecursive',
      button: '.boom1',
      shows: '.caught',
      what: 'the first call of a template that calls itself',
    },
    {
      fixture: 'tryTemplateProp',
      button: '.boom',
      shows: '.caught',
      what: 'a template passed to a component as a prop',
    },
  ];
  for (const { fixture, button, shows, what } of nearest) {
    it(`${fixture}: sends the error of ${what} to the right #catch`, async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => logged.mockRestore());
      await resume(fixture, {});
      click(document.querySelector(button)!);
      await waitFor(() => expect(document.querySelector(shows)).not.toBeNull());
      expect(logged).not.toHaveBeenCalled();
      expect(document.querySelectorAll('.inner, .caught')).toHaveLength(1);
    });
  }

  // The template is declared above the scope that holds the inner `#try`.
  it('tryTemplateNested: sends the error of a template in a #try inside another to the inner #catch', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => logged.mockRestore());
    await resume('tryTemplateNested', {});
    click(document.querySelector('.boom')!);
    await waitFor(() => expect(text('.inner')).toBe('Error: kid threw'));
    expect(document.querySelector('.caught')).toBeNull();
    expect(logged).not.toHaveBeenCalled();
  });

  it('tryTemplateTwice: catches the error of the call of the template in the #try', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => logged.mockRestore());
    await resume('tryTemplateTwice', {});
    click(document.querySelector('.boom')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: boom threw'));
    expect(document.querySelector('.boom')).toBeNull();
    expect(document.querySelector('.outside')).not.toBeNull();
    expect(logged).not.toHaveBeenCalled();
  });

  // The template is declared above the scope that holds the `#try`. In the block fixture, the
  // button is in an `#if` of the template. In the function fixture, a function calls it.
  for (const [fixture, name] of [
    ['tryTemplateFor', 'a'],
    ['tryTemplateFor', 'b'],
    ['tryTemplateBlock', 'b'],
    ['tryTemplateFunction', 'b'],
  ] as const) {
    it(`${fixture}: catches the error of item ${name} in its own #try`, async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => logged.mockRestore());
      await resume(fixture, {});
      click(document.querySelector(`.${name}`)!);
      await waitFor(() => expect(text(`.caught-${name}`)).toBe(`Error: ${name} threw`));
      expect(document.querySelectorAll('.caught')).toHaveLength(1);
      expect(document.querySelectorAll('button')).toHaveLength(1);
      expect(logged).not.toHaveBeenCalled();
    });
  }

  it('tryTemplatePropToggle: catches the error of a template prop that the child renders again', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => logged.mockRestore());
    await resume('tryTemplatePropToggle', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.boom')).toBeNull());
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.boom')).not.toBeNull());
    click(document.querySelector('.boom')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: kid threw'));
    expect(logged).not.toHaveBeenCalled();
  });

  for (const fixture of ['tryTemplateIf', 'tryTemplatePropIf']) {
    it(`${fixture}: catches the error of a template in a #try that the browser rendered`, async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => logged.mockRestore());
      await resume(fixture, {});
      click(document.querySelector('.boom')!);
      await waitFor(() => expect(text('.caught')).toBe('Error: kid threw'));
      click(document.querySelector('.toggle')!);
      await waitFor(() => expect(document.querySelector('.caught')).toBeNull());
      click(document.querySelector('.toggle')!);
      await waitFor(() => expect(document.querySelector('.boom')).not.toBeNull());
      click(document.querySelector('.boom')!);
      await waitFor(() => expect(text('.caught')).toBe('Error: kid threw'));
      expect(logged).not.toHaveBeenCalled();
    });
  }
});

describe('an async memo that a browser render reads only with await', () => {
  /** Collects the unhandled rejections of the test. */
  function watchUnhandled(): unknown[] {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    onTestFinished(() => {
      process.off('unhandledRejection', onUnhandled);
    });
    return unhandled;
  }

  // The server waits at the `await` and throws there, so the browser reports the rejection. An
  // `await` in a memo that nothing reads does not count: neither memo runs (see above).
  const hosts = [
    ['awaitReadHost', 'as a statement, `await side;`'],
    // The memo that reads it shows in the markup, so both run and the error is reported once.
    ['awaitShownHost', 'in a memo that the markup shows, `$memo((await side).length)`'],
  ] as const;
  for (const [host, read] of hosts) {
    it(`reports its rejection once when the read is ${read}`, async () => {
      const unhandled = watchUnhandled();
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      await resume(host, {});
      click(document.querySelector('.show')!);
      await waitFor(() => expect(document.querySelector('.kid')).not.toBeNull());
      await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
      await new Promise((done) => setTimeout(done, 30));
      expect(errors).toHaveBeenCalledTimes(1);
      expect(String(errors.mock.calls[0]![0])).toBe('Error: await failed');
      expect(unhandled.map(String)).toEqual([]);
    });
  }

  it('sends its rejection to the nearest #catch', async () => {
    const unhandled = watchUnhandled();
    await resume('awaitReadTry', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: await failed'));
    expect(document.querySelector('.kid')).toBeNull();
    expect(unhandled.map(String)).toEqual([]);
  });
});

describe('an async memo whose input never changes, in a browser render', () => {
  /** Shows the page, then renders the part with the memo in the browser. */
  async function showMemo(page: string): Promise<void> {
    await resume(page, {});
    click(document.querySelector('.show')!);
  }

  it('fills its text in a child component', async () => {
    await showMemo('gapMarkupHost');
    await waitFor(() => expect(text('.value')).toBe('gap ok'));
  });

  it('fills its text in a child component whose handler reads it', async () => {
    await showMemo('gapMarkupReadHost');
    await waitFor(() => expect(text('.value')).toBe('gap ok'));
  });

  it('fills its text when its input is a signal that nothing writes', async () => {
    await showMemo('gapMarkupSignalHost');
    await waitFor(() => expect(text('.value')).toBe('gap ok'));
  });

  it('fills its text in a block script', async () => {
    await showMemo('gapMarkupInline');
    await waitFor(() => expect(text('.value')).toBe('gap ok'));
  });

  it('fills its text in a block script when the promise settles in a microtask', async () => {
    await showMemo('gapMarkupNow');
    await waitFor(() => expect(text('.value')).toBe('gap ok'));
  });

  it('fills its text in a block inside the block script, and next to it', async () => {
    await showMemo('gapMarkupNested');
    await waitFor(() =>
      expect([...document.querySelectorAll('.value')].map((p) => p.textContent)).toEqual([
        'gap ok',
        'gap ok',
      ]),
    );
  });

  it('reports a rejection that two renders read once', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    await showMemo('gapMarkupNestedFail');
    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    await new Promise((done) => setTimeout(done, 30));
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]![0])).toBe('Error: gap failed');
  });

  it('reports the rejection of a memo that the markup awaits once', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    const fails = vi.fn<() => void>();
    await showMemo('gapMarkupAwaitFail');
    await waitFor(() => expect(text('.caught')).toBe('Error: gap failed'));
    window.addEventListener('brumate:error', fails);
    onTestFinished(() => window.removeEventListener('brumate:error', fails));
    await new Promise((done) => setTimeout(done, 30));
    expect(fails).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });

  it('holds the block while another memo of the scope still loads, as the server does', async () => {
    await showMemo('gapMarkupTwo');
    await new Promise((done) => setTimeout(done, 40));
    expect(document.querySelector('.value')).toBeNull();
  });

  it('fills its text between other text', async () => {
    await showMemo('gapMarkupText');
    await waitFor(() => expect(text('.value')).toBe('Value: gap ok.'));
  });

  it('fills an attribute and an expression that read it', async () => {
    await showMemo('gapMarkupAttribute');
    await waitFor(() => expect(text('.value')).toBe('GAP OK'));
    expect(document.querySelector('.value')!.getAttribute('title')).toBe('gap ok');
  });

  for (const [where, page] of [
    ['a child component', 'gapMarkupFailHost'],
    ['a block script', 'gapMarkupFailInline'],
  ]) {
    it(`sends its rejection in ${where} to the nearest #catch`, async () => {
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown): void => {
        unhandled.push(reason);
      };
      process.on('unhandledRejection', onUnhandled);
      onTestFinished(() => {
        process.off('unhandledRejection', onUnhandled);
      });
      await showMemo(page!);
      await waitFor(() => expect(text('.caught')).toBe('Error: gap failed'));
      expect(document.querySelector('.value')).toBeNull();
      await new Promise((done) => setTimeout(done, 30));
      expect(unhandled.map(String)).toEqual([]);
    });
  }
});

describe('an async memo that gives a string, with await inside, in a browser render', () => {
  /** Collects unhandled rejections until the test ends. */
  function watchUnhandled(): unknown[] {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    onTestFinished(() => {
      process.off('unhandledRejection', onUnhandled);
    });
    return unhandled;
  }

  it('fills its text and an attribute', async () => {
    await resume('primitiveAwaitHost', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.value')).toBe('Hi Ada'));
    expect(document.querySelector('.value')!.getAttribute('title')).toBe('Hi Ada');
  });

  it('fills text that reads an array memo with await inside', async () => {
    await resume('primitiveAwaitHost', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.names')).toBe('Ada'));
  });

  it('sends its rejection to the nearest #catch', async () => {
    const unhandled = watchUnhandled();
    await resume('primitiveAwaitFailTry', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: gap failed'));
    expect(document.querySelector('.value')).toBeNull();
    await new Promise((done) => setTimeout(done, 30));
    expect(unhandled.map(String)).toEqual([]);
  });

  it('reports its rejection to the page once when no #try catches it', async () => {
    const unhandled = watchUnhandled();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    await resume('primitiveAwaitFailHost', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(errors).toHaveBeenCalledTimes(1));
    await new Promise((done) => setTimeout(done, 30));
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]![0])).toBe('Error: gap failed');
    expect(unhandled.map(String)).toEqual([]);
  });
});

describe('a block, prop or function that reads a constant async memo, in a browser render', () => {
  it('renders an #if header from a memo that settles to null', async () => {
    await resume('gapBlockIfNull', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(texts('.value')).toEqual(['none']));
  });

  it('holds a component whose function prop reads the memo, as the server does', async () => {
    await resume('gapBlockFunctionProp', {});
    click(document.querySelector('.show')!);
    await new Promise((done) => setTimeout(done, 40));
    expect(texts('.value')).toEqual([]);
  });

  const cases: [string, string, string, string[]][] = [
    ['an #if header', 'gapBlockIf', '.value', ['admin']],
    ['a #switch case', 'gapBlockSwitch', '.value', ['admin']],
    ['a #for list', 'gapBlockFor', '.item', ['a', 'b']],
    ['a component prop', 'gapBlockProp', '.value', ['Ada']],
    ['a function in markup', 'gapBlockFunction', '.value', ['Ada']],
  ];
  for (const [what, page, selector, expected] of cases) {
    it(`renders ${what} from the settled value on the server`, async () => {
      await resume(page, { open: true });
      expect(texts(selector)).toEqual(expected);
    });

    it(`renders ${what} from the settled value in the browser`, async () => {
      await resume(page, {});
      // Every content that the page shows on the way, so a wrong one shown first fails too. A
      // held-back insert leaves its element empty until the value settles.
      const shown: string[][] = [];
      const observer = new MutationObserver(() => {
        const content = texts(selector);
        if (content.join('') !== '') {
          shown.push(content);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      onTestFinished(() => observer.disconnect());
      click(document.querySelector('.show')!);
      await waitFor(() => expect(texts(selector)).toEqual(expected));
      await new Promise((done) => setTimeout(done, 30));
      expect(texts(selector)).toEqual(expected);
      for (const content of shown) {
        expect(content).toEqual(expected);
      }
    });

    it(`sends a rejection that ${what} reads to the nearest #catch, once`, async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      onTestFinished(() => errors.mockRestore());
      const fails = vi.fn<() => void>();
      window.addEventListener('brumate:error', fails);
      onTestFinished(() => window.removeEventListener('brumate:error', fails));
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown): void => {
        unhandled.push(reason);
      };
      process.on('unhandledRejection', onUnhandled);
      onTestFinished(() => {
        process.off('unhandledRejection', onUnhandled);
      });
      await resume(`${page}Fail`, {});
      click(document.querySelector('.show')!);
      await waitFor(() => expect(texts('.caught')).toEqual(['Error: gap failed']));
      expect(document.querySelector(selector)).toBeNull();
      await new Promise((done) => setTimeout(done, 30));
      expect(texts('.caught')).toEqual(['Error: gap failed']);
      expect(fails).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
      expect(unhandled.map(String)).toEqual([]);
    });
  }
});

describe('a constant async memo in a body that the browser clones', () => {
  // A `#try` body used to render HTML, and a `#client` block in it holds a `<template>`.
  for (const [what, page] of [
    ['a #try body', 'cloneTry'],
    ['a #try body with a #client block', 'cloneTemplate'],
  ] as const) {
    it(`renders ${what} from the settled value on the server`, async () => {
      await resume(page, { open: true });
      expect(texts('.value')).toEqual(['Ada']);
    });

    it(`fills ${what} when the memo settles in the browser`, async () => {
      await resume(page, {});
      const shown: string[][] = [];
      const observer = new MutationObserver(() => {
        const content = texts('.value');
        if (content.join('') !== '') {
          shown.push(content);
        }
      });
      observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      onTestFinished(() => observer.disconnect());
      click(document.querySelector('.show')!);
      await waitFor(() => expect(texts('.value')).toEqual(['Ada']));
      await new Promise((done) => setTimeout(done, 30));
      expect(texts('.value')).toEqual(['Ada']);
      for (const content of shown) {
        expect(content).toEqual(['Ada']);
      }
    });
  }

  it('starts the #client block of a cloned body once', async () => {
    await resume('cloneTemplate', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(texts('.later')).toEqual(['later']));
    await new Promise((done) => setTimeout(done, 30));
    expect(texts('.later')).toEqual(['later']);
  });
});

describe('a #try body that throws in the browser', () => {
  it('shows the #catch body and keeps no scope of the body', async () => {
    await resume('tryScopes', {});
    const client = await import('../src/runtime/client.ts');
    const before = client.scopes.size;
    click(document.querySelector('.go')!);
    await waitFor(() => expect(texts('.caught')).toEqual(['Error: boom']));
    expect(texts('.value')).toEqual([]);
    // The scopes of the `#if` and `#catch` bodies and the button's; the thrown body's is 4 with it.
    expect(client.scopes.size - before).toBe(3);
  });
});

describe('#loading in markup that the browser renders', () => {
  function userLoads(): UserLoad[] {
    return ((globalThis as { userLoads?: UserLoad[] }).userLoads ??= []);
  }

  /** The IDs of the user loads so far. */
  function loadedIds(): number[] {
    const ids: number[] = [];
    for (const load of userLoads()) {
      ids.push(load.id);
    }
    return ids;
  }

  const settled = new Set<UserLoad>();

  /** Settles the first load of a user that has not settled yet. */
  async function settleUser(id: number, error?: Error): Promise<void> {
    let found: UserLoad | undefined;
    for (const load of userLoads()) {
      if (load.id === id && !settled.has(load)) {
        found = load;
        break;
      }
    }
    settled.add(found!);
    if (error) {
      found!.fail(error);
    } else {
      found!.done({ name: `ada${id}` });
    }
    await new Promise((done) => setTimeout(done, 0));
  }

  /** The texts of the elements that match. */
  function texts(selector: string): string[] {
    const shown: string[] = [];
    for (const element of document.querySelectorAll(selector)) {
      shown.push(element.textContent!.trim());
    }
    return shown;
  }

  /** The page without its state records, to compare the markup before and after a wait. */
  function markup(): string {
    return document.body.innerHTML.replace(/<script[\s\S]*?<\/script>/g, '');
  }

  /** Every content of `selector` and `.fallback` that the page shows on the way. */
  function watchShown(): string[] {
    const shown: string[] = [];
    const observer = new MutationObserver(() => {
      const now = [...texts('.fallback'), ...texts('.user')].join(',');
      if (shown.at(-1) !== now) {
        shown.push(now);
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    onTestFinished(() => observer.disconnect());
    return shown;
  }

  afterEach(() => {
    userLoads().length = 0;
    settled.clear();
  });

  it('shows the fallback until the memo of a child component in an #if that opens loads', async () => {
    await resume('loadingHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    expect(texts('.fallback')).toEqual(['loading']);
    expect(texts('.user')).toEqual([]);
    await settleUser(1);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1']));
    expect(texts('.fallback')).toEqual([]);
    // The memo loads once: the refresh after the insert takes the settled value.
    await new Promise((done) => setTimeout(done, 20));
    expect(loadedIds()).toEqual([1]);
  });

  it('shows the fallback until a memo of a block script in the body loads', async () => {
    await resume('loadingScript', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    expect(texts('.fallback')).toEqual(['loading']);
    expect(texts('.user')).toEqual([]);
    await settleUser(1);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1']));
    expect(texts('.fallback')).toEqual([]);
  });

  it('shows the fallback of a component that the browser renders until a memo that its body reads loads', async () => {
    await resume('loadingSelfHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    expect(texts('.fallback')).toEqual(['loading']);
    expect(texts('.user')).toEqual([]);
    await settleUser(1);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1']));
    expect(texts('.fallback')).toEqual([]);
    const render = readFileSync(join(output, 'LoadingSelf.brm.render.ts'), 'utf8');
    // The body counts the memo that it reads from outside.
    expect(render).toContain('$$b.countLoads($$s1, [], [[$$s1, 1]]);');
  });

  it('shows the fallback until an awaited memo of a child component loads', async () => {
    await resume('loadingWaitHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    expect(texts('.fallback')).toEqual(['loading']);
    await settleUser(1);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1 ADA1 0']));
    expect(texts('.fallback')).toEqual([]);
    // Handlers of the body work after it shows.
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1 ADA1 1']));
    expect(loadedIds()).toEqual([1]);
  });

  it('shows the fallback of a #for row that is added later, row by row', async () => {
    await resume('loadingRows', {});
    click(document.querySelector('.add')!);
    await waitFor(() => expect(loadedIds()).toEqual([3]));
    expect(texts('.fallback')).toEqual(['loading 3']);
    click(document.querySelector('.add')!);
    await waitFor(() => expect(loadedIds()).toEqual([3, 4]));
    expect(texts('.fallback')).toEqual(['loading 3', 'loading 4']);
    await settleUser(4);
    await waitFor(() => expect(texts('.user')).toEqual(['ada4']));
    expect(texts('li')).toEqual(['loading 3', 'ada4']);
    await settleUser(3);
    await waitFor(() => expect(texts('li')).toEqual(['ada3', 'ada4']));
  });

  it('keeps the content of a body that showed while an update loads again', async () => {
    await resume('loadingHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    await settleUser(1);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1']));
    const shown = watchShown();
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    await new Promise((done) => setTimeout(done, 20));
    expect(texts('.user')).toEqual(['ada1']);
    await settleUser(2);
    await waitFor(() => expect(texts('.user')).toEqual(['ada2']));
    // No fallback on the way.
    expect(shown).toEqual(['ada2']);
  });

  describe('a block that opens while its memo loads or holds an error', () => {
    /** The `brumate:error` events of the test. */
    function watchErrors(): unknown[] {
      const errors: unknown[] = [];
      function onError(event: Event): void {
        errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
      }
      window.addEventListener('brumate:error', onError);
      onTestFinished(() => window.removeEventListener('brumate:error', onError));
      return errors;
    }

    /** Renders the page, whose server load of user 1 settles, and resumes it with the block closed. */
    async function start(name = 'loadingReopen', ...ids: number[]): Promise<void> {
      const server = await import(file(`${name}.brm.ts`));
      const { html, state, pending } = await renderParts(server.default, {});
      show(html + state);
      await startLoader();
      for (const id of ids.length > 0 ? ids : [1]) {
        // oxlint-disable-next-line no-await-in-loop -- The loads settle in order.
        await settleUser(id);
      }
      for await (const chunk of pending) {
        appendChunk(chunk);
      }
    }

    /** Clicks the button of the page and waits for the code of its handler. */
    async function tap(name: string): Promise<void> {
      click(document.querySelector(`.${name}`)!);
      await new Promise((done) => setTimeout(done, 20));
    }

    it('shows the fallback when the block opens while the memo loads', async () => {
      const errors = watchErrors();
      await start();
      await tap('toggle');
      await waitFor(() => expect(texts('.user')).toEqual(['ada1']));
      await tap('toggle');
      expect(texts('.user')).toEqual([]);
      await tap('next');
      await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
      await tap('toggle');
      await waitFor(() => expect(texts('.fallback')).toEqual(['loading']));
      expect(texts('.user')).toEqual([]);
      await settleUser(2);
      await waitFor(() => expect(texts('.user')).toEqual(['ada2']));
      expect(texts('.fallback')).toEqual([]);
      expect(errors).toEqual([]);
    });

    it('shows the #catch body when the block opens while the memo holds an error', async () => {
      const errors = watchErrors();
      await start();
      await tap('next');
      await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
      await settleUser(2, new Error('boom2'));
      await tap('toggle');
      await waitFor(() => expect(texts('.caught')).toEqual(['Error: boom2']));
      expect(texts('.user')).toEqual([]);
      expect(texts('.fallback')).toEqual([]);
      expect(errors).toEqual([]);
    });

    it('shows the fallback when a reset renders the body while the memo loads', async () => {
      const errors = watchErrors();
      await start();
      await tap('toggle');
      await waitFor(() => expect(texts('.user')).toEqual(['ada1']));
      await tap('next');
      await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
      await settleUser(2, new Error('boom2'));
      await waitFor(() => expect(texts('.caught')).toEqual(['Error: boom2']));
      await tap('next');
      await waitFor(() => expect(loadedIds()).toEqual([1, 2, 3]));
      await settleUser(3);
      await tap('next');
      await waitFor(() => expect(loadedIds()).toEqual([1, 2, 3, 4]));
      await tap('reset');
      await waitFor(() => expect(texts('.fallback')).toEqual(['loading']));
      expect(texts('.user')).toEqual([]);
      await settleUser(4);
      await waitFor(() => expect(texts('.user')).toEqual(['ada4']));
      expect(texts('.fallback')).toEqual([]);
      expect(errors).toEqual([]);
    });

    it('counts a memo that only a #try reads, in the #loading body around it', async () => {
      const errors = watchErrors();
      await start('loadingReopenNested', 1, 101);
      await tap('toggle');
      await waitFor(() => expect(texts('.user')).toEqual(['ada1']));
      await tap('toggle');
      await tap('next');
      await waitFor(() => expect(loadedIds()).toEqual([1, 101, 2, 102]));
      await settleUser(2, new Error('boom2'));
      await settleUser(102);
      await tap('toggle');
      await waitFor(() => expect(texts('.caught')).toEqual(['Error: boom2']));
      expect(texts('.other')).toEqual(['ada102']);
      expect(texts('.fallback')).toEqual([]);
      expect(errors).toEqual([]);
    });

    it('follows the memo that the block names, not another with the same old value', async () => {
      const errors = watchErrors();
      await start('loadingReopenSame', 1, 1);
      await tap('toggle');
      await waitFor(() => expect(texts('.user')).toEqual(['1 1']));
      await tap('toggle');
      await tap('next');
      await waitFor(() => expect(loadedIds()).toEqual([1, 1, 2, 2]));
      await tap('toggle');
      await waitFor(() => expect(texts('.fallback')).toEqual(['loading']));
      // The first load of 2 is the memo `a`: the block waits for `b`.
      await settleUser(2);
      await new Promise((done) => setTimeout(done, 20));
      expect(texts('.fallback')).toEqual(['loading']);
      expect(texts('.user')).toEqual([]);
      await settleUser(2);
      await waitFor(() => expect(texts('.user')).toEqual(['1 1']));
      expect(errors).toEqual([]);
    });

    it('shows the #catch of each #try that reads a memo that holds an error', async () => {
      const errors = watchErrors();
      // The server waits for the memo, since a `#try` that holds no `#loading` reads it.
      const server = await import(file('loadingReopenTwo.brm.ts'));
      const rendering = renderParts(server.default, {});
      await waitFor(() => expect(loadedIds()).toEqual([1]));
      await settleUser(1);
      const { html, state } = await rendering;
      show(html + state);
      await startLoader();
      await tap('toggle');
      await waitFor(() => expect(texts('.one')).toEqual(['ada1']));
      await tap('toggle');
      await tap('next');
      await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
      await settleUser(2, new Error('boom2'));
      await tap('toggle');
      await waitFor(() =>
        expect(texts('.caught')).toEqual(['one Error: boom2', 'two Error: boom2']),
      );
      expect(errors).toEqual([]);
    });

    /** Closes the block, loads user 2 and 3, and opens the block while both load. */
    async function reopenWithTwoLoads(): Promise<void> {
      await start();
      await tap('toggle');
      await waitFor(() => expect(texts('.user')).toEqual(['ada1']));
      await tap('toggle');
      await tap('next');
      await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
      await tap('toggle');
      await waitFor(() => expect(texts('.fallback')).toEqual(['loading']));
      await tap('next');
      await waitFor(() => expect(loadedIds()).toEqual([1, 2, 3]));
    }

    it('follows the latest load when the first one settles while the latest is pending', async () => {
      const errors = watchErrors();
      await reopenWithTwoLoads();
      await settleUser(2);
      await new Promise((done) => setTimeout(done, 20));
      expect(texts('.user')).toEqual([]);
      expect(texts('.fallback')).toEqual(['loading']);
      await settleUser(3);
      await waitFor(() => expect(texts('.user')).toEqual(['ada3']));
      expect(texts('.fallback')).toEqual([]);
      expect(errors).toEqual([]);
    });

    it('shows the body when the latest load settles before the first', async () => {
      const errors = watchErrors();
      await reopenWithTwoLoads();
      await settleUser(3);
      await waitFor(() => expect(texts('.user')).toEqual(['ada3']));
      expect(texts('.fallback')).toEqual([]);
      await settleUser(2);
      await new Promise((done) => setTimeout(done, 20));
      expect(texts('.user')).toEqual(['ada3']);
      expect(errors).toEqual([]);
    });

    it('drops the error of a load that a newer load replaced', async () => {
      const errors = watchErrors();
      await reopenWithTwoLoads();
      await settleUser(2, new Error('boom2'));
      await settleUser(3);
      await waitFor(() => expect(texts('.user')).toEqual(['ada3']));
      expect(texts('.caught')).toEqual([]);
      expect(errors).toEqual([]);
    });
  });

  it('drops a body whose block closed during the wait, and opens again', async () => {
    await resume('loadingHost', {});
    const before = markup();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(markup()).toBe(before));
    await settleUser(1);
    await new Promise((done) => setTimeout(done, 20));
    expect(markup()).toBe(before);
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 1]));
    expect(texts('.fallback')).toEqual(['loading']);
    await settleUser(1);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1']));
    expect(texts('.fallback')).toEqual([]);
  });

  it('shows the bodies of a #reveal in order, and one fallback at a time', async () => {
    await resume('loadingReveal', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2, 3]));
    // `collapsed`: only the first fallback shows.
    expect(texts('.fallback')).toEqual(['one']);
    await settleUser(3);
    await settleUser(2);
    await new Promise((done) => setTimeout(done, 20));
    expect(texts('.user')).toEqual([]);
    expect(texts('.fallback')).toEqual(['one']);
    await settleUser(1);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1', 'ada2', 'ada3']));
    expect(texts('.fallback')).toEqual([]);
  });

  it('brings in the next fallback of a #reveal when a body shows', async () => {
    await resume('loadingReveal', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2, 3]));
    await settleUser(1);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1']));
    expect(texts('.fallback')).toEqual(['two']);
    await settleUser(2);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1', 'ada2']));
    expect(texts('.fallback')).toEqual(['three']);
    await settleUser(3);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1', 'ada2', 'ada3']));
  });

  it('orders the #loading blocks of the components that a #reveal renders', async () => {
    await resume('loadingRevealParts', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    expect(texts('.fallback')).toEqual(['loading', 'loading']);
    await settleUser(2);
    await new Promise((done) => setTimeout(done, 20));
    expect(texts('.user')).toEqual([]);
    await settleUser(1);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1', 'ada2']));
    expect(texts('.fallback')).toEqual([]);
  });

  it('sends a rejected load to the #catch around the block, once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fails = vi.fn<() => void>();
    window.addEventListener('brumate:error', fails);
    onTestFinished(() => window.removeEventListener('brumate:error', fails));
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason);
    };
    process.on('unhandledRejection', onUnhandled);
    onTestFinished(() => {
      process.off('unhandledRejection', onUnhandled);
    });
    await resume('loadingTry', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    expect(texts('.fallback')).toEqual(['loading']);
    await settleUser(1, new Error('No user 1'));
    await waitFor(() => expect(texts('.caught')).toEqual(['Error: No user 1']));
    await new Promise((done) => setTimeout(done, 30));
    expect(texts('.caught')).toEqual(['Error: No user 1']);
    expect(texts('.fallback')).toEqual([]);
    expect(fails).not.toHaveBeenCalled();
    expect(unhandled.map(String)).toEqual([]);
  });

  it('keeps the fallback of a body whose load fails, and reports the error once', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const errors: unknown[] = [];
    function onError(event: Event): void {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    }
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('loadingHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    await settleUser(1, new Error('No user 1'));
    await waitFor(() => expect(errors.map(String)).toEqual(['Error: No user 1']));
    await new Promise((done) => setTimeout(done, 30));
    expect(errors).toHaveLength(1);
    expect(texts('.fallback')).toEqual(['loading']);
    expect(document.querySelector('.user')).toBeNull();
    // Closed and opened again, it loads again.
    click(document.querySelector('.toggle')!);
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 1]));
    await settleUser(1);
    await waitFor(() => expect(texts('.user')).toEqual(['ada1']));
  });

  it('ships no fallback for a page whose #loading blocks only the server renders', () => {
    const source = `<script>
  import { $memo, $signal } from 'brumate/signals';
  import { loadUser } from './waitData.ts';
  let n = $signal(0);
  const user = $memo(loadUser(1));
</script>

<button onClick=(() => n++)>{n}</button>
#loading {
  <p>{user.name}</p>
} #else {
  <p>Server fallback</p>
}
`;
    const { client, parts } = compile(source, { filename: 'serverLoading.brm' });
    for (const code of [client, ...Object.values(parts)]) {
      expect(code).not.toContain('Server fallback');
      expect(code).not.toContain('$$b.loading(');
    }
    // A block that the browser renders ships its fallback.
    const inBlock = compile(source.replace('#loading {', '#if (n > 0) {\n#loading {') + '}\n', {
      filename: 'clientLoading.brm',
    });
    const code = [inBlock.client, ...Object.values(inBlock.parts)].join('\n');
    expect(code).toContain('Server fallback');
    expect(code).toContain('$$b.loading(');
    // The core keeps the count of the memos that markup reads only for such a block.
    expect(getFeatures(inBlock).loading).toBe(true);
    const counter = compile(
      `<script>\n  import { $signal } from 'brumate/signals';\n  let n = $signal(0);\n</script>\n\n<p>{n}</p>\n`,
      { filename: 'counter.brm' },
    );
    expect(getFeatures(counter).loading).toBe(false);
  });
});

describe('the bundles that state records name', () => {
  /** A component with one slot, rendered with the bundles of a build. */
  async function renderRoot(id: string, base?: number): Promise<string> {
    const Root: Component = async (_props, ctx) => {
      ctx.slots(ctx.scope(1, undefined, id), [1]);
      return `<p>${id}</p>`;
    };
    // The chunk of each bundle, as a file that exports the modules of its components.
    const chunks: Record<string, string> = {};
    for (const name of ['Page', 'Next']) {
      writeFileSync(
        join(output, `bundle-${name}.js`),
        `export const modules = { ${name}: { id: '${name}', props: {}, g: {} } };\n`,
      );
      chunks[name] = file(`bundle-${name}.js`);
    }
    const bundles = {
      chunks,
      styles: { Page: [file('page.css')] },
      members: { Page: ['Page'], Next: ['Next'] },
    };
    const { html, state } = await renderParts(Root, {}, { bundles, base, nonce: 'n0nce' });
    return html + state;
  }

  beforeAll(() => {
    // The stylesheets are files that the DOM environment cannot fetch.
    const { settings } = (window as unknown as { happyDOM: { settings: Record<string, boolean> } })
      .happyDOM;
    settings.disableCSSFileLoading = true;
    settings.handleDisabledFileLoadingAsSuccess = true;
  });

  afterEach(() => {
    document.head.innerHTML = '';
  });

  it('load with the entry, and give `load` the modules of what the page names so far', async () => {
    const page = await renderRoot('Page');
    expect(page).toContain(`b-load="${file('bundle-Page.js')} ${file('page.css')}"`);
    show(page);
    vi.resetModules();
    const { load } = await import('../src/runtime/bundles.ts');
    // The stylesheet of the bundle is in the head at once, with the nonce of the record, and a
    // navigation keeps it.
    const links = document.head.querySelectorAll<HTMLLinkElement>('link[rel=stylesheet]');
    expect(links).toHaveLength(1);
    expect(links[0]!.getAttribute('nonce')).toBe('n0nce');
    expect(links[0]!.hasAttribute('b-bundle')).toBe(true);
    expect((await load('Page'))?.id).toBe('Page');
    // A component that no bundle holds has no client code.
    expect(await load('Other')).toBeUndefined();
    // The state of a page that navigation adds names the bundles of that page.
    appendChunk(await renderRoot('Next', 10));
    expect((await load('Next'))?.id).toBe('Next');
    // The record of the next page names the stylesheet again, which the page has.
    expect(document.head.querySelectorAll('link[rel=stylesheet]')).toHaveLength(1);
  });

  it('give no module before a record names a bundle', async () => {
    vi.resetModules();
    const { load } = await import('../src/runtime/bundles.ts');
    expect(load('Page')).toBeUndefined();
  });
});

describe('await in block scripts, #for rows and markup of a browser render', () => {
  function userLoads(): UserLoad[] {
    return ((globalThis as { userLoads?: UserLoad[] }).userLoads ??= []);
  }

  function loadedIds(): number[] {
    const ids: number[] = [];
    for (const load of userLoads()) {
      ids.push(load.id);
    }
    return ids;
  }

  const settled = new Set<UserLoad>();

  /** The loads that have not settled. */
  function inFlight(): number[] {
    const ids: number[] = [];
    for (const load of userLoads()) {
      if (!settled.has(load)) {
        ids.push(load.id);
      }
    }
    return ids;
  }

  /** Settles the first load of a user that has not settled yet. */
  async function settleUser(id: number, error?: Error): Promise<void> {
    let found: UserLoad | undefined;
    for (const load of userLoads()) {
      if (load.id === id && !settled.has(load)) {
        found = load;
        break;
      }
    }
    settled.add(found!);
    if (error) {
      found!.fail(error);
    } else {
      found!.done({ name: `ada${id}` });
    }
    await new Promise((done) => setTimeout(done, 0));
  }

  function users(): string[] {
    const shown: string[] = [];
    for (const user of document.querySelectorAll('.user')) {
      shown.push(user.textContent!);
    }
    return shown;
  }

  function markup(): string {
    return document.body.innerHTML.replace(/<script[\s\S]*?<\/script>/g, '');
  }

  /** The `brumate:error` events of the test. */
  function watchErrors(): unknown[] {
    const errors: unknown[] = [];
    function onError(event: Event): void {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    }
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    return errors;
  }

  afterEach(() => {
    userLoads().length = 0;
    settled.clear();
    clearRuns();
  });

  it('waits in the script of an #if body, and runs the code after the await once', async () => {
    const errors = watchErrors();
    await resume('awaitIf', {});
    clearRuns();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    // The #if keeps the old branch until the new body settles, as the server holds the page.
    expect(document.querySelector('.old')).not.toBeNull();
    expect(users()).toEqual([]);
    expect(runsOf('after')).toEqual([]);
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ADA1']));
    expect(document.querySelector('.old')).toBeNull();
    expect(runsOf('after')).toEqual(['after ada1']);
    await new Promise((done) => setTimeout(done, 20));
    expect(loadedIds()).toEqual([1]);
    // An update after the wait reaches the memo.
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    await settleUser(2);
    await waitFor(() => expect(document.querySelector('.user')!.textContent).toMatch(/^ada2 /));
    expect(errors).toEqual([]);
  });

  it('waits for the newer load when a value that the memo reads changes during the wait', async () => {
    await resume('awaitIf', {});
    clearRuns();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    await settleUser(1);
    expect(users()).toEqual([]);
    await settleUser(2);
    await waitFor(() => expect(users()).toEqual(['ada2 ADA2']));
    expect(runsOf('after')).toEqual(['after ada2']);
  });

  it('leaves no markup when the #if closes during the wait, and opens again', async () => {
    await resume('awaitIf', {});
    const before = markup();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.old')).not.toBeNull());
    expect(markup()).toBe(before);
    await settleUser(1);
    expect(markup()).toBe(before);
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 1]));
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ADA1']));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(markup()).toBe(before));
  });

  it('keeps the rows of a #for that wait in their scripts, as they move and go', async () => {
    const errors = watchErrors();
    await resume('awaitRows', {});
    click(document.querySelector('.add')!);
    click(document.querySelector('.add')!);
    click(document.querySelector('.add')!);
    await waitFor(() => expect(loadedIds()).toEqual([3, 4, 5]));
    // The rows keep their places while they wait: no row renders or loads again.
    click(document.querySelector('.reverse')!);
    await new Promise((done) => setTimeout(done, 20));
    await settleUser(4);
    await waitFor(() => expect(users()).toEqual(['ada4 ADA4']));
    await settleUser(3);
    await settleUser(5);
    await waitFor(() => expect(users()).toEqual(['ada5 ADA5', 'ada4 ADA4', 'ada3 ADA3']));
    click(document.querySelector('.reverse')!);
    await waitFor(() => expect(users()).toEqual(['ada3 ADA3', 'ada4 ADA4', 'ada5 ADA5']));
    click(document.querySelector('.drop')!);
    await waitFor(() => expect(users()).toEqual(['ada4 ADA4', 'ada5 ADA5']));
    expect(loadedIds()).toEqual([3, 4, 5]);
    expect(errors).toEqual([]);
  });

  it('drops a row that leaves its list during the wait', async () => {
    await resume('awaitRows', {});
    click(document.querySelector('.add')!);
    click(document.querySelector('.add')!);
    await waitFor(() => expect(loadedIds()).toEqual([3, 4]));
    click(document.querySelector('.drop')!);
    await new Promise((done) => setTimeout(done, 20));
    await settleUser(3);
    await settleUser(4);
    await waitFor(() => expect(users()).toEqual(['ada4 ADA4']));
    await new Promise((done) => setTimeout(done, 20));
    expect(users()).toEqual(['ada4 ADA4']);
    expect(loadedIds()).toEqual([3, 4]);
  });

  it('starts independent loads together and a dependent one when its input settles', async () => {
    const errors = watchErrors();
    await resume('awaitStarts', {});
    clearRuns();
    click(document.querySelector('.toggle')!);
    // `b` reads nothing of `a`, so its load starts before the wait for `a`, as on the server.
    await waitFor(() => expect(inFlight()).toEqual([2, 1]));
    expect(runsOf('between')).toEqual([]);
    // `c` reads `a`: it starts after `a` settles and the statement between ran, while `b` loads.
    await settleUser(1);
    await waitFor(() => expect(inFlight()).toEqual([2, 14]));
    expect(runsOf('between')).toEqual(['between ada1']);
    // `d` reads `b`: it starts when `b` settles, before the wait for `c` ends.
    await settleUser(2);
    await waitFor(() => expect(inFlight()).toEqual([14, 24]));
    expect(users()).toEqual([]);
    await settleUser(24);
    await settleUser(14);
    await waitFor(() => expect(users()).toEqual(['ada1 ada2 ada14 ada24']));
    expect(runsOf('between')).toEqual(['between ada1']);
    expect(loadedIds()).toEqual([2, 1, 14, 24]);
    expect(errors).toEqual([]);
    const update = readFileSync(join(output, 'awaitStarts.brm.client.update.ts'), 'utf8');
    expect(update).toContain('const $$w_b = $$b.started(() => (loadUser(2)));');
    expect(update).toContain(
      'const $$w_d = $$b.after([$$w_b], (b) => (loadUser(b.name.length + 20)));',
    );
  });

  it('reports a load that rejects before its await once, at the await', async () => {
    const errors = watchErrors();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resume('awaitStarts', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([2, 1]));
    // Nothing handles `b` until its await, and no unhandled rejection fires.
    await settleUser(2, new Error('No user 2'));
    await new Promise((done) => setTimeout(done, 20));
    expect(errors).toEqual([]);
    await settleUser(1);
    await waitFor(() => expect(errors).toHaveLength(1));
    expect(String(errors[0])).toBe('Error: No user 2');
    expect(users()).toEqual([]);
    // `d` reads `b`, so it never loads.
    expect(loadedIds()).toEqual([2, 1, 14]);
  });

  it('waits at the start of markup that awaits a memo, of its body or of the scope around', async () => {
    const errors = watchErrors();
    await resume('awaitMarkup', {});
    click(document.querySelector('.toggle')!);
    click(document.querySelector('.add')!);
    await waitFor(() => expect(inFlight()).toEqual([1, 50, 3]));
    expect(users()).toEqual([]);
    await settleUser(3);
    await waitFor(() => expect(users()).toEqual(['ada3']));
    // The body waits for its memo, and the #if in it for a memo of the body. The #if around
    // holds the body until both settle.
    await settleUser(1);
    await new Promise((done) => setTimeout(done, 20));
    expect(users()).toEqual(['ada3']);
    await settleUser(50);
    await waitFor(() => expect(users()).toEqual(['ada1', 'ada50', 'ada3']));
    expect(loadedIds()).toEqual([1, 50, 3]);
    expect(errors).toEqual([]);
    // The #if gets the value of the memo of the body around it as a constant of its rest.
    const update = readFileSync(join(output, 'awaitMarkup.brm.client.update.ts'), 'utf8');
    expect(update).toMatch(/const \[,*shared\] = \$\$v;/);
  });

  it('waits in the markup and in an #if of a component that the browser renders', async () => {
    const errors = watchErrors();
    await resume('awaitInnerHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([101]));
    expect(document.querySelector('.label')).toBeNull();
    await settleUser(101);
    // The #if of the component renders after the markup's wait, and the #if of the host holds
    // the component until both settle.
    await waitFor(() => expect(inFlight()).toEqual([1]));
    expect(document.querySelector('.label')).toBeNull();
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1']));
    expect(document.querySelector('.label')!.textContent).toBe('ada101');
    expect(loadedIds()).toEqual([101, 1]);
    expect(errors).toEqual([]);
  });

  it('waits in the scripts of #key and #try bodies', async () => {
    const errors = watchErrors();
    await resume('awaitInline', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([30, 40]));
    expect(users()).toEqual([]);
    // The #if holds its body until both settle.
    await settleUser(40);
    await new Promise((done) => setTimeout(done, 20));
    expect(users()).toEqual([]);
    await settleUser(30);
    await waitFor(() => expect(users()).toEqual(['key ada30', 'try ada40']));
    // A new key renders the body again, which waits again. The #key keeps the old body until then.
    // The old body stays live until the swap, so its memo loads the new key too.
    click(document.querySelector('.next')!);
    await waitFor(() => expect(inFlight()).toEqual([31, 31]));
    expect(users()).toEqual(['key ada30', 'try ada40']);
    await settleUser(31);
    await settleUser(31);
    await waitFor(() => expect(users()).toEqual(['key ada31', 'try ada40']));
    expect(document.querySelector('.caught')).toBeNull();
    expect(errors).toEqual([]);
  });

  it('keeps a row whose first await has a value and whose second waits', async () => {
    const errors = watchErrors();
    await resume('awaitInline', {});
    click(document.querySelector('.add')!);
    click(document.querySelector('.add')!);
    await waitFor(() => expect(inFlight()).toEqual([3, 4]));
    await settleUser(4);
    await waitFor(() => expect(users()).toEqual(['1 ada4']));
    await settleUser(3);
    await waitFor(() => expect(users()).toEqual(['1 ada3', '1 ada4']));
    click(document.querySelector('.add')!);
    await waitFor(() => expect(inFlight()).toEqual([5]));
    await settleUser(5);
    await waitFor(() => expect(users()).toEqual(['1 ada3', '1 ada4', '1 ada5']));
    expect(loadedIds()).toEqual([3, 4, 5]);
    expect(errors).toEqual([]);
  });

  it('waits in the script of a #loading (memo) body, and shows #else again as the memo loads', async () => {
    const errors = watchErrors();
    await resume('awaitLoadingOn', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([1, 70]));
    expect(document.querySelector('.fallback')).not.toBeNull();
    await settleUser(70);
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ada70']));
    expect(document.querySelector('.fallback')).toBeNull();
    click(document.querySelector('.next')!);
    await waitFor(() => expect(document.querySelector('.fallback')).not.toBeNull());
    await settleUser(2);
    await waitFor(() => expect(users()).toEqual(['ada2 ada70']));
    expect(document.querySelector('.fallback')).toBeNull();
    expect(loadedIds()).toEqual([1, 70, 2]);
    expect(errors).toEqual([]);
  });

  it('resumes a #loading (memo) body with an await that holds a component and a block', async () => {
    const errors = watchErrors();
    await resume('awaitLoadingNestedOn', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(inFlight()).toEqual([1, 70]));
    expect(document.querySelector('.fallback')).not.toBeNull();
    await settleUser(70);
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ada70']));
    expect(document.querySelector('.fallback')).toBeNull();
    expect(text('.nested')).toBe('ada70');
    expect(text('span')).toBe('ada70');
    // The block inside the body keeps working after the body is in the page.
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(text('.nested')).toBe('off'));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(text('.nested')).toBe('ada70'));
    expect(document.querySelectorAll('.user')).toHaveLength(1);
    expect(document.querySelectorAll('span')).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it('shows the #loading fallback until the await in the script of its body settles', async () => {
    await resume('awaitLoading', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    expect(document.querySelector('.fallback')).not.toBeNull();
    expect(users()).toEqual([]);
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1']));
    expect(document.querySelector('.fallback')).toBeNull();
  });
});

describe('#loading (memo)', () => {
  function userLoads(): UserLoad[] {
    return ((globalThis as { userLoads?: UserLoad[] }).userLoads ??= []);
  }

  const settled = new Set<UserLoad>();

  // The loads of a test are of no use to the next one.
  afterEach(() => {
    delete (globalThis as { userLoads?: UserLoad[] }).userLoads;
  });

  /** Settles the first load of each user that has not settled yet. */
  async function settleUser(...ids: number[]): Promise<void> {
    for (const id of ids) {
      let found: UserLoad | undefined;
      for (const load of userLoads()) {
        if (load.id === id && !settled.has(load)) {
          found = load;
          break;
        }
      }
      settled.add(found!);
      found!.done({ name: `ada${id}` });
    }
    await new Promise((done) => setTimeout(done, 0));
  }

  /** The texts of the elements that match and show. */
  function shown(selector: string): string[] {
    const texts: string[] = [];
    for (const element of document.querySelectorAll<HTMLElement>(selector)) {
      if (element.style.display !== 'none') {
        texts.push(element.textContent!.trim());
      }
    }
    return texts;
  }

  /** What `loadingOn.brm` logged. */
  function log(): string[] {
    return ((globalThis as { loadingOnLog?: string[] }).loadingOnLog ??= []);
  }

  /**
   * Renders a page whose `#loading` body streams in after the users of `ids` load, and shows it
   * with the loader started.
   */
  async function streamed(name: string, ids: number[]): Promise<void> {
    const server = await import(file(`${name}.brm.ts`));
    const { html, state, pending } = await renderParts(server.default, {});
    show(html + state);
    await startLoader();
    expect(shown('.fallback')).toEqual(['loading']);
    await settleUser(...ids);
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
  }

  afterEach(() => {
    userLoads().length = 0;
    settled.clear();
    log().length = 0;
  });

  it('hides a body that the server streamed in, and shows #else over it while the memo loads', async () => {
    await streamed('loadingOn', [1, 10]);
    await waitFor(() => expect(shown('.user')).toEqual(['ada1']));
    expect(shown('.fallback')).toEqual([]);
    const name = document.querySelector('.user')!;
    const field = document.querySelector<HTMLInputElement>('.field')!;
    field.value = 'typed';
    click(document.querySelector('.next')!);
    await waitFor(() => expect(shown('.fallback')).toEqual(['loading']));
    expect(shown('.user')).toEqual([]);
    expect(name.isConnected).toBe(true);
    await settleUser(2);
    await waitFor(() => expect(shown('.user')).toEqual(['ada2']));
    expect(shown('.fallback')).toEqual([]);
    // The same nodes, with what the user typed.
    expect(document.querySelector('.user')).toBe(name);
    expect(document.querySelector('.field')).toBe(field);
    expect(field.value).toBe('typed');
  });

  it('hides a body that the server rendered in place', async () => {
    const server = await import(file('loadingOnInPlace.brm.ts'));
    const rendered = renderParts(server.default, {});
    await waitFor(() => expect(userLoads().length).toBe(1));
    await settleUser(1);
    const { html, state } = await rendered;
    show(html + state);
    await startLoader();
    expect(shown('.user')).toEqual(['ada1']);
    const name = document.querySelector('.user')!;
    click(document.querySelector('.next')!);
    await waitFor(() => expect(shown('.fallback')).toEqual(['loading']));
    expect(shown('.user')).toEqual([]);
    // A reader outside the body keeps the old value.
    expect(shown('.outside')).toEqual(['ada1']);
    await settleUser(2);
    await waitFor(() => expect(shown('.user')).toEqual(['ada2']));
    expect(shown('.fallback')).toEqual([]);
    expect(document.querySelector('.user')).toBe(name);
  });

  it('keeps the content while a memo that the header does not name loads', async () => {
    await streamed('loadingOn', [1, 10]);
    await waitFor(() => expect(shown('.note')).toEqual(['ada10']));
    click(document.querySelector('.other')!);
    await waitFor(() => expect(userLoads().length).toBe(3));
    await new Promise((done) => setTimeout(done, 20));
    expect(shown('.fallback')).toEqual([]);
    expect(shown('.note')).toEqual(['ada10']);
    await settleUser(11);
    await waitFor(() => expect(shown('.note')).toEqual(['ada11']));
    expect(shown('.fallback')).toEqual([]);
  });

  it('pauses the effects and listeners of the hidden body, which updates still reach', async () => {
    await streamed('loadingOn', [1, 10]);
    await waitFor(() => expect(shown('.user')).toEqual(['ada1']));
    // An effect runs again after a write, as the server ran it first.
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(log()).toEqual(['effect 1']));
    click(document.querySelector('.next')!);
    await waitFor(() => expect(shown('.fallback')).toEqual(['loading']));
    expect(log()).toEqual(['effect 1', 'cleanup']);
    click(document.querySelector('.bump')!);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    await waitFor(() => expect(document.querySelector('.count')!.textContent).toBe('2'));
    expect(shown('.count')).toEqual([]);
    await new Promise((done) => setTimeout(done, 20));
    expect(log()).toEqual(['effect 1', 'cleanup']);
    await settleUser(2);
    await waitFor(() => expect(log()).toEqual(['effect 1', 'cleanup', 'effect 2']));
    expect(shown('.count')).toEqual(['2']);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }));
    await waitFor(() => expect(log()).toContain('key'));
  });

  it('holds while a memo upstream of the named one loads', async () => {
    await streamed('loadingOnChain', [1]);
    await waitFor(() => expect(shown('.user')).toEqual(['ADA1']));
    const name = document.querySelector('.user')!;
    click(document.querySelector('.next')!);
    await waitFor(() => expect(shown('.fallback')).toEqual(['loading']));
    expect(shown('.user')).toEqual([]);
    await settleUser(2);
    await waitFor(() => expect(shown('.user')).toEqual(['ADA2']));
    expect(shown('.fallback')).toEqual([]);
    expect(document.querySelector('.user')).toBe(name);
  });

  it('holds a #loading body whose memo reads a property of a pending memo, in the browser', async () => {
    const errors: unknown[] = [];
    const onError = (event: Event): void => {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    };
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('pendingReadChainHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(shown('.fallback')).toEqual(['Loading']));
    expect(shown('.label')).toEqual([]);
    await settleUser(1);
    await waitFor(() => expect(shown('.label')).toEqual(['ADA1']));
    expect(shown('.fallback')).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('reads a property of a pending memo in a function prop that the browser renders', async () => {
    const errors: unknown[] = [];
    const onError = (event: Event): void => {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    };
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('pendingReadFnHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(text('.title')).toBe('USER1'));
    await waitFor(() => expect(text('.live')).toBe('user1'));
    click(document.querySelector('.next')!);
    await waitFor(() => expect(text('.live')).toBe('user2'));
    await waitFor(() => expect(text('.title')).toBe('USER2'));
    expect(errors).toEqual([]);
  });

  it('reads a property of a pending memo in a function prop of a page without signals', async () => {
    const errors: unknown[] = [];
    const onError = (event: Event): void => {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    };
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('pendingReadStaticHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(userLoads()).toHaveLength(1));
    await settleUser(1);
    await waitFor(() => expect(text('.live')).toBe('ada1'));
    await waitFor(() => expect(text('.title')).toBe('ADA1'));
    expect(errors).toEqual([]);
  });

  it('writes a markup read of a pending memo through a function prop once the memo settles', async () => {
    await resume('pendingReadDirectHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(userLoads()).toHaveLength(1));
    expect(document.querySelector('.live')?.textContent ?? '').toBe('');
    await settleUser(1);
    await waitFor(() => expect(text('.live')).toBe('ada1'));
  });

  describe.each([
    ['#if header', () => text('.if'), 'yes'],
    [
      '#for list',
      () => [...document.querySelectorAll('.for')].map((item) => item.textContent),
      ['ada1', 'b'],
    ],
    ['#key value', () => document.querySelector('.key')?.getAttribute('data-name'), 'ada1'],
    ['component prop', () => text('.prop'), 'ada1'],
    ['class value', () => document.querySelector('.cls-ada1') !== null, true],
    ['style value', () => document.querySelector<HTMLElement>('.cls-ada1')?.style.color, 'red'],
    ['value attribute', () => document.querySelector('.bound')?.getAttribute('value'), 'ada1'],
  ])('a function that reads a pending memo in a %s', (_name, read, expected) => {
    it('waits for the memo and shows its value', async () => {
      const errors: unknown[] = [];
      const onError = (event: Event): void => {
        errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
      };
      window.addEventListener('brumate:error', onError);
      onTestFinished(() => window.removeEventListener('brumate:error', onError));
      await resume('pendingReadFormsHost', {});
      click(document.querySelector('.toggle')!);
      await waitFor(() => expect(userLoads()).toHaveLength(1));
      await settleUser(1);
      await waitFor(() => expect(read()).toEqual(expected));
      expect(errors).toEqual([]);
    });
  });

  it('reports the rejection of a pending memo that a memo reads once, to the #try', async () => {
    const errors: unknown[] = [];
    const onError = (event: Event): void => {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    };
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('pendingReadFailHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(userLoads()).toHaveLength(1));
    userLoads()[0]!.fail(new Error('no user'));
    await waitFor(() => expect(text('.caught')).toContain('no user'));
    expect(document.querySelectorAll('.caught')).toHaveLength(1);
    await new Promise((done) => setTimeout(done, 20));
    expect(errors).toEqual([]);
  });

  it('computes nothing for a block that closed before the pending memo settled', async () => {
    onTestFinished(() => {
      delete (globalThis as { computes?: number }).computes;
    });
    await resume('pendingReadFailHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(userLoads()).toHaveLength(1));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.fallback')).toBe(null));
    await settleUser(1);
    await new Promise((done) => setTimeout(done, 20));
    expect((globalThis as { computes?: number }).computes).toBeUndefined();
    expect(document.querySelector('.label')).toBe(null);
  });

  it('holds a body that the browser rendered', async () => {
    const server = await import(file('loadingOnHost.brm.ts'));
    const { html, state, pending } = await renderParts(server.default, {});
    show(html + state);
    await settleUser(1);
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    await startLoader();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(shown('.user')).toEqual(['ada1']));
    const name = document.querySelector('.user')!;
    const field = document.querySelector<HTMLInputElement>('.field')!;
    field.value = 'typed';
    click(document.querySelector('.next')!);
    await waitFor(() => expect(shown('.fallback')).toEqual(['loading']));
    expect(shown('.user')).toEqual([]);
    await settleUser(2);
    await waitFor(() => expect(shown('.user')).toEqual(['ada2']));
    expect(shown('.fallback')).toEqual([]);
    expect(document.querySelector('.user')).toBe(name);
    expect(field.value).toBe('typed');
    // A block that closes while the body is held takes the fallback with it.
    click(document.querySelector('.next')!);
    await waitFor(() => expect(shown('.fallback')).toEqual(['loading']));
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.fallback')).toBe(null));
    expect(document.querySelector('.user')).toBe(null);
    await settleUser(3);
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(shown('.user')).toEqual(['ada3']));
    expect(shown('.fallback')).toEqual([]);
  });

  it('shows #else while an action refreshes the memo', async () => {
    const server = await import(file('loadingRefresh.brm.ts'));
    const runtime = await import('../src/runtime/server.ts');
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) =>
      runtime.handleRequest(server.rpc, new Request(`http://localhost${url}`, init)),
    );
    const { html, state, pending } = await runtime.render(server.default, {});
    show(html + state);
    for await (const chunk of pending) {
      appendChunk(chunk);
    }
    await startLoader();
    expect(shown('li')).toEqual(['Ada']);
    const field = document.querySelector<HTMLInputElement>('.field')!;
    field.value = 'typed';
    let open!: () => void;
    const gate = new Promise<void>((done) => {
      open = done;
    });
    (globalThis as { listGate?: Promise<void> }).listGate = gate;
    onTestFinished(() => {
      delete (globalThis as { listGate?: Promise<void> }).listGate;
    });
    click(document.querySelector('.add')!);
    await waitFor(() => expect(shown('.fallback')).toEqual(['loading']));
    expect(shown('.names')).toEqual([]);
    open();
    await waitFor(() => expect(shown('li')).toEqual(['Ada', 'Grace']));
    expect(shown('.fallback')).toEqual([]);
    expect(document.querySelector('.field')).toBe(field);
    expect(field.value).toBe('typed');
  });
});

describe('a block outside every #loading that the browser renders', () => {
  function userLoads(): UserLoad[] {
    return ((globalThis as { userLoads?: UserLoad[] }).userLoads ??= []);
  }

  function loadedIds(): number[] {
    const ids: number[] = [];
    for (const load of userLoads()) {
      ids.push(load.id);
    }
    return ids;
  }

  /** Settles the first load of a user that has not settled yet. */
  async function settleUser(id: number): Promise<void> {
    for (const load of userLoads()) {
      if (load.id === id && !settledLoads.has(load)) {
        settledLoads.add(load);
        load.done({ name: `ada${id}` });
        break;
      }
    }
    await new Promise((done) => setTimeout(done, 0));
  }

  const settledLoads = new Set<UserLoad>();

  function users(): string[] {
    const shown: string[] = [];
    for (const user of document.querySelectorAll('.user')) {
      shown.push(user.textContent!);
    }
    return shown;
  }

  /** The page without its state records. */
  function markup(): string {
    return document.body.innerHTML.replace(/<script[\s\S]*?<\/script>/g, '');
  }

  afterEach(() => {
    userLoads().length = 0;
    settledLoads.clear();
    clearRuns();
  });

  it('keeps the old branch of an #if until the new one settles', async () => {
    await resume('waitHost', {});
    clearRuns();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    // The new body waits out of the page: the old branch stays, and its sibling waits with it.
    expect(document.querySelector('.old')).not.toBeNull();
    expect(document.querySelector('.sib')).toBeNull();
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ADA1 0']));
    expect(document.querySelector('.sib')).not.toBeNull();
    expect(document.querySelector('.old')).toBeNull();
    expect(runsOf('before')).toEqual(['before 1']);
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(users()).toEqual(['ada1 ADA1 1']));
    expect(loadedIds()).toEqual([1]);
  });

  it('drops the held branch when the #if switches back, and takes it back before it settles', async () => {
    await resume('waitHost', {});
    const before = markup();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    click(document.querySelector('.toggle')!);
    await new Promise((done) => setTimeout(done, 0));
    expect(markup()).toBe(before);
    // B, A, B: the held body still waits, so it does not load again.
    click(document.querySelector('.toggle')!);
    await new Promise((done) => setTimeout(done, 0));
    expect(loadedIds()).toEqual([1]);
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ADA1 0']));
    expect(document.querySelector('.old')).toBeNull();
    // Switched back for good, the held body never shows.
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(document.querySelector('.old')).not.toBeNull());
    const closed = markup();
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 1]));
    click(document.querySelector('.toggle')!);
    await settleUser(1);
    await new Promise((done) => setTimeout(done, 20));
    expect(markup()).toBe(closed);
    expect(users()).toEqual([]);
  });

  it('holds a new branch for a prop that its parent writes during the hold', async () => {
    await resume('waitHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    await settleUser(1);
    expect(document.querySelector('.old')).not.toBeNull();
    expect(users()).toEqual([]);
    await settleUser(2);
    await waitFor(() => expect(users()).toEqual(['ada2 ADA2 0']));
    expect(document.querySelector('.old')).toBeNull();
    expect(loadedIds()).toEqual([1, 2]);
  });

  it('shows a new #for row when its waits settle, in its place', async () => {
    await resume('waitRows', {});
    click(document.querySelector('.add')!);
    await waitFor(() => expect(loadedIds()).toEqual([3]));
    expect(document.querySelectorAll('li')).toHaveLength(0);
    // The next update finds the held row by its marker and does not render it again.
    click(document.querySelector('.add')!);
    await waitFor(() => expect(loadedIds()).toEqual([3, 4]));
    await settleUser(4);
    await waitFor(() => expect(users()).toEqual(['ada4 ADA4 0']));
    expect(document.querySelectorAll('li')).toHaveLength(1);
    await settleUser(3);
    await waitFor(() => expect(users()).toEqual(['ada3 ADA3 0', 'ada4 ADA4 0']));
    expect(loadedIds()).toEqual([3, 4]);
    click(document.querySelectorAll('.inc')[0]!);
    await waitFor(() => expect(users()).toEqual(['ada3 ADA3 1', 'ada4 ADA4 0']));
  });

  it('removes what the old body rendered during the hold when the new body shows', async () => {
    await resume('holdNestedHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1]));
    // The old body is live: a block in it opens during the hold.
    click(document.querySelector('.inner')!);
    await waitFor(() => expect(runsOf('client')).toEqual(['client n']));
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1 ADA1 0']));
    expect(document.querySelector('.part')).toBeNull();
    expect(runsOf('cleanup')).toEqual(['cleanup n']);
  });

  it('keeps the rows of a #for until its fallback settles', async () => {
    await resume('holdEmptyHost', {});
    click(document.querySelector('.clear')!);
    await waitFor(() => expect(loadedIds()).toEqual([9]));
    expect(document.querySelectorAll('.row')).toHaveLength(1);
    await settleUser(9);
    await waitFor(() => expect(users()).toEqual(['ada9 ADA9 0']));
    expect(document.querySelectorAll('.row')).toHaveLength(0);
    // Rows again before the fallback settles: the held fallback goes.
    click(document.querySelector('.add')!);
    await waitFor(() => expect(document.querySelectorAll('.row')).toHaveLength(1));
    expect(users()).toEqual([]);
    click(document.querySelector('.clear')!);
    await waitFor(() => expect(loadedIds()).toEqual([9, 9]));
    click(document.querySelector('.add')!);
    await new Promise((done) => setTimeout(done, 20));
    await settleUser(9);
    await new Promise((done) => setTimeout(done, 20));
    expect(users()).toEqual([]);
    expect(document.querySelector('.row')!.textContent).toBe('2');
  });

  it('keeps the old body of a #key until the body for the new key settles', async () => {
    await resume('holdKeyHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([7]));
    await settleUser(7);
    await waitFor(() => expect(users()).toEqual(['ada7 ADA7 0']));
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(users()).toEqual(['ada7 ADA7 1']));
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([7, 7]));
    expect(users()).toEqual(['ada7 ADA7 1']);
    await settleUser(7);
    // The new body starts over.
    await waitFor(() => expect(users()).toEqual(['ada7 ADA7 0']));
    // Back to the key that shows: the held body goes when it settles.
    click(document.querySelector('.inc')!);
    await waitFor(() => expect(users()).toEqual(['ada7 ADA7 1']));
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([7, 7, 7]));
    click(document.querySelector('.back')!);
    // The handler loads its module first.
    await new Promise((done) => setTimeout(done, 20));
    await settleUser(7);
    await new Promise((done) => setTimeout(done, 20));
    expect(users()).toEqual(['ada7 ADA7 1']);
  });

  it('runs the script of a new body that does not wait before the cleanups of the old one', async () => {
    await resume('holdOrderHost', {});
    click(document.querySelector('.a')!);
    await waitFor(() => expect(runsOf('client')).toEqual(['client a']));
    clearRuns();
    click(document.querySelector('.b')!);
    await waitFor(() => expect(runsOf('client')).toEqual(['client b']));
    // The new body renders before the old one goes, so its `$client` callbacks and effects still
    // start after the old cleanups.
    expect(runs()).toEqual(['script b', 'cleanup a', 'client b']);
    expect(document.querySelector('.part')!.textContent).toBe('b');
  });

  it('turns on for a build whose browser code waits at an await', () => {
    const waits = compile(readFileSync(join(input, 'WaitUser.brm'), 'utf8'), {
      filename: 'WaitUser.brm',
    });
    expect(getFeatures(waits).rootWait).toBe(true);
    const counter = compile(
      `<script>\n  import { $signal } from 'brumate/signals';\n  let n = $signal(0);\n</script>\n\n<p>{n}</p>\n`,
      { filename: 'counter.brm' },
    );
    expect(getFeatures(counter).rootWait).toBe(false);
  });
});

describe('a write during the first of two awaits in a browser render', () => {
  function userLoads(): UserLoad[] {
    return ((globalThis as { userLoads?: UserLoad[] }).userLoads ??= []);
  }

  function loadedIds(): number[] {
    const ids: number[] = [];
    for (const load of userLoads()) {
      ids.push(load.id);
    }
    return ids;
  }

  const settledLoads = new Set<UserLoad>();

  /** Settles the first load of a user that has not settled yet. */
  async function settleUser(id: number): Promise<void> {
    for (const load of userLoads()) {
      if (load.id === id && !settledLoads.has(load)) {
        settledLoads.add(load);
        load.done({ name: `ada${id}` });
        break;
      }
    }
    await new Promise((done) => setTimeout(done, 0));
  }

  function users(): string[] {
    const shown: string[] = [];
    for (const user of document.querySelectorAll('.user')) {
      shown.push(user.textContent!);
    }
    return shown;
  }

  afterEach(() => {
    userLoads().length = 0;
    settledLoads.clear();
    clearRuns();
  });

  it('does not update the later awaited memo before its slot holds a value', async () => {
    const errors: unknown[] = [];
    function onError(event: Event): void {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    }
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('waitDestrHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    // The prop changes during the first wait, so both memos load again.
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2, 2, 3]));
    await settleUser(1);
    await settleUser(2);
    await settleUser(2);
    await settleUser(3);
    await waitFor(() => expect(users()).toEqual(['ada2 ada3 AC2 0']));
    await new Promise((done) => setTimeout(done, 20));
    expect(loadedIds()).toEqual([1, 2, 2, 3]);
    expect(errors).toEqual([]);
  });

  it('computes a memo after the awaits that reads the later awaited memo', async () => {
    const errors: unknown[] = [];
    function onError(event: Event): void {
      errors.push((event as CustomEvent<{ error: unknown }>).detail.error);
    }
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('waitDerivedHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2]));
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2, 2, 3]));
    await settleUser(1);
    await settleUser(2);
    await settleUser(2);
    await settleUser(3);
    await waitFor(() => expect(users()).toEqual(['ada2 ADA3 ready']));
    // A later prop write computes the memo again, and it is not left pending.
    click(document.querySelector('.next')!);
    await waitFor(() => expect(loadedIds()).toEqual([1, 2, 2, 3, 3, 4]));
    await settleUser(3);
    await settleUser(4);
    await waitFor(() => expect(users()).toEqual(['ada3 ADA4 ready']));
    expect(errors).toEqual([]);
  });
});

describe('a #try that the browser renders around a wait', () => {
  function userLoads(): UserLoad[] {
    return ((globalThis as { userLoads?: UserLoad[] }).userLoads ??= []);
  }

  const settled = new Set<UserLoad>();

  /** The loads that have not settled. */
  function inFlight(): number[] {
    const ids: number[] = [];
    for (const load of userLoads()) {
      if (!settled.has(load)) {
        ids.push(load.id);
      }
    }
    return ids;
  }

  /** Settles the first load of a user that has not settled yet. */
  async function settleUser(id: number, error?: Error): Promise<void> {
    let found: UserLoad | undefined;
    for (const load of userLoads()) {
      if (load.id === id && !settled.has(load)) {
        found = load;
        break;
      }
    }
    settled.add(found!);
    if (error) {
      found!.fail(error);
    } else {
      found!.done({ name: `ada${id}` });
    }
    await new Promise((done) => setTimeout(done, 0));
  }

  function users(): string[] {
    const shown: string[] = [];
    for (const user of document.querySelectorAll('.user')) {
      shown.push(user.textContent!);
    }
    return shown;
  }

  function caught(selector = '.caught'): string[] {
    const shown: string[] = [];
    for (const element of document.querySelectorAll(selector)) {
      shown.push(element.textContent!);
    }
    return shown;
  }

  /** The `brumate:error` events and the `onError` reports of the test. */
  function watchErrors(): { unhandled: unknown[]; reported: unknown[] } {
    const unhandled: unknown[] = [];
    const reported: unknown[] = [];
    function onError(event: Event): void {
      unhandled.push((event as CustomEvent<{ error: unknown }>).detail.error);
    }
    window.addEventListener('brumate:error', onError);
    const spy = vi.spyOn(console, 'error').mockImplementation((error: unknown) => {
      reported.push(error);
    });
    onTestFinished(() => {
      window.removeEventListener('brumate:error', onError);
      spy.mockRestore();
    });
    return { unhandled, reported };
  }

  afterEach(() => {
    userLoads().length = 0;
    settled.clear();
  });

  it('shows the #catch body for a rejected await in the #try body, and reset renders it again', async () => {
    const errors = watchErrors();
    await resume('tryWait', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([1]));
    await settleUser(1, new Error('no user'));
    await waitFor(() => expect(caught()).toEqual(['Error: no user']));
    expect(users()).toEqual([]);
    expect(errors.unhandled).toEqual([]);
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(inFlight()).toEqual([1]));
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1']));
    expect(caught()).toEqual([]);
    expect(errors.unhandled).toEqual([]);
    expect(errors.reported).toEqual([]);
  });

  it('shows the #catch body for a throw in the rest of the render after the wait', async () => {
    const errors = watchErrors();
    await resume('tryWait', {});
    for (let i = 1; i < 13; i++) {
      click(document.querySelector('.next')!);
    }
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([13]));
    await settleUser(13);
    await waitFor(() => expect(caught()).toEqual(['Error: bad user']));
    expect(users()).toEqual([]);
    click(document.querySelector('.next')!);
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(inFlight()).toEqual([14]));
    await settleUser(14);
    await waitFor(() => expect(users()).toEqual(['ada14']));
    expect(errors.unhandled).toEqual([]);
  });

  it('shows the #catch body for a rejected await in a child component', async () => {
    const errors = watchErrors();
    await resume('tryWaitKidHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([1]));
    await settleUser(1, new Error('no kid'));
    await waitFor(() => expect(caught()).toEqual(['Error: no kid']));
    expect(users()).toEqual([]);
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(inFlight()).toEqual([1]));
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1']));
    expect(caught()).toEqual([]);
    expect(errors.unhandled).toEqual([]);
  });

  it('shows the #catch body for a throw in the rest of a child component', async () => {
    const errors = watchErrors();
    await resume('tryWaitKidHost', {});
    for (let i = 1; i < 13; i++) {
      click(document.querySelector('.next')!);
    }
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([13]));
    await settleUser(13);
    await waitFor(() => expect(caught()).toEqual(['Error: bad kid']));
    expect(users()).toEqual([]);
    expect(errors.unhandled).toEqual([]);
  });

  it('shows the #catch body of a #try in a component that the browser renders', async () => {
    const errors = watchErrors();
    await resume('tryWaitSelfHost', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([1]));
    await settleUser(1, new Error('no self'));
    await waitFor(() => expect(caught()).toEqual(['Error: no self']));
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(inFlight()).toEqual([1]));
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1']));
    expect(errors.unhandled).toEqual([]);
  });

  it('shows the #catch body for a rejected await in a #for row', async () => {
    const errors = watchErrors();
    await resume('tryWaitRows', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([1, 2]));
    await settleUser(1);
    await settleUser(2, new Error('no row'));
    await waitFor(() => expect(caught()).toEqual(['Error: no row']));
    expect(users()).toEqual([]);
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(inFlight()).toEqual([1, 2]));
    await settleUser(1);
    await settleUser(2);
    await waitFor(() => expect(users()).toEqual(['ada1', 'ada2']));
    // A row that the list adds later fails into the same #catch.
    click(document.querySelector('.add')!);
    await waitFor(() => expect(inFlight()).toEqual([3]));
    await settleUser(3, new Error('no new row'));
    await waitFor(() => expect(caught()).toEqual(['Error: no new row']));
    expect(users()).toEqual([]);
    expect(errors.unhandled).toEqual([]);
  });

  it('shows the #catch body in place of a #loading fallback for a rejected await', async () => {
    const errors = watchErrors();
    await resume('tryWaitLoading', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([1]));
    await waitFor(() => expect(document.querySelector('.fallback')).not.toBeNull());
    await settleUser(1, new Error('no load'));
    await waitFor(() => expect(caught()).toEqual(['Error: no load']));
    expect(document.querySelector('.fallback')).toBeNull();
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(inFlight()).toEqual([1]));
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1']));
    expect(document.querySelector('.fallback')).toBeNull();
    expect(errors.unhandled).toEqual([]);
  });

  it('shows the #catch body of a #try inside a #loading body, and the body', async () => {
    const errors = watchErrors();
    await resume('tryWaitInLoading', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([1]));
    await waitFor(() => expect(document.querySelector('.fallback')).not.toBeNull());
    await settleUser(1, new Error('no load'));
    await waitFor(() => expect(caught()).toEqual(['Error: no load']));
    expect(document.querySelector('.fallback')).toBeNull();
    expect(document.querySelector('.head')).not.toBeNull();
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(inFlight()).toEqual([1]));
    await settleUser(1);
    await waitFor(() => expect(users()).toEqual(['ada1']));
    expect(errors.unhandled).toEqual([]);
  });

  it('shows the #catch body once when two rows fail at once', async () => {
    const errors = watchErrors();
    await resume('tryWaitRows', {});
    click(document.querySelector('.toggle')!);
    await waitFor(() => expect(inFlight()).toEqual([1, 2]));
    const failure = new Error('no rows');
    userLoads()[0]!.fail(failure);
    userLoads()[1]!.fail(new Error('no row 2'));
    await waitFor(() => expect(caught()).toEqual(['Error: no rows']));
    await new Promise((done) => setTimeout(done, 20));
    expect(caught()).toEqual(['Error: no rows']);
    expect(errors.unhandled).toEqual([]);
  });

  it('shows the first error when two effects of the body throw in the same flush', async () => {
    const errors = watchErrors();
    await resume('tryTwoEffects', {});
    click(document.querySelector('.bump')!);
    await waitFor(() => expect(caught()).toEqual(['Error: first 1']));
    await new Promise((done) => setTimeout(done, 20));
    expect(caught()).toEqual(['Error: first 1']);
    expect(errors.unhandled).toEqual([]);
  });

  it('shows the #catch body of the innermost #try', async () => {
    const errors = watchErrors();
    await resume('tryWaitNested', {});
    click(document.querySelector('.toggle')!);
    // The inner body renders in the rest of the outer one, so its load starts after the outer load.
    await waitFor(() => expect(inFlight()).toEqual([1]));
    await settleUser(1);
    await waitFor(() => expect(inFlight()).toEqual([2]));
    await settleUser(2, new Error('no inner'));
    await waitFor(() => expect(caught('.inner')).toEqual(['Error: no inner']));
    expect(caught('.outer')).toEqual([]);
    expect(users()).toEqual(['ada1']);
    click(document.querySelector('.reset')!);
    await waitFor(() => expect(inFlight()).toEqual([2]));
    await settleUser(2);
    await waitFor(() => expect(users()).toEqual(['ada1', 'ada2']));
    expect(caught('.inner')).toEqual([]);
    expect(errors.unhandled).toEqual([]);
  });
});

describe('a promise in markup', () => {
  function markupLoads(): MarkupLoad[] {
    return ((globalThis as { markupLoads?: MarkupLoad[] }).markupLoads ??= []);
  }

  /** Settles the loads of `key` that have not settled, and waits for the writes after them. */
  async function settle(key: string, value: unknown): Promise<void> {
    const loads = markupLoads();
    for (const load of loads.filter((entry) => entry.key === key)) {
      load.done(value);
      loads.splice(loads.indexOf(load), 1);
    }
    await new Promise((done) => setTimeout(done, 0));
  }

  afterEach(() => {
    markupLoads().length = 0;
    (globalThis as { markupCalls?: string[] }).markupCalls = [];
  });

  it('renders the value of a promise in text and attributes on the server, which waits', async () => {
    const server = await import(file('markupServer.brm.ts'));
    const page = await renderParts(server.default, {});
    show(page.html);
    expect(text('.text')).toBe('hello world');
    const attributes = document.querySelector('.attribute')!;
    expect(attributes.getAttribute('title')).toBe('a title');
    // A boolean attribute is there for true and gone for false, and null removes the attribute.
    expect(attributes.hasAttribute('hidden')).toBe(false);
    expect(attributes.hasAttribute('data-gone')).toBe(false);
    expect(attributes.getAttribute('data-on')).toBe('true');
    expect(document.querySelector('.spread')!.getAttribute('title')).toBe('spread title');
    expect(document.querySelector('.spread')!.getAttribute('lang')).toBe('en');
  });

  it('streams a #loading body with its final attributes once its promises settle', async () => {
    const server = await import(file('markupServerLoading.brm.ts'));
    const page = await renderParts(server.default, {});
    show(page.html + page.state);
    await startLoader();
    expect(text('.before')).toBe('Before');
    expect(text('.fallback')).toBe('Loading');
    expect(document.querySelector('.text')).toBeNull();
    const chunks: string[] = [];
    for await (const chunk of page.pending) {
      chunks.push(chunk);
      appendChunk(chunk);
    }
    expect(chunks.join('')).toContain('title="late title"');
    await waitFor(() => expect(text('.text')).toBe('late text'));
    expect(document.querySelector('.text')!.getAttribute('title')).toBe('late title');
    expect(document.querySelector('.fallback')).toBeNull();
  });

  it('does not call the expression again on resume, and calls it when a signal it reads changes', async () => {
    await resume('markupResume', {});
    expect(text('.text')).toBe('text 1');
    await new Promise((done) => setTimeout(done, 30));
    expect((globalThis as { markupCalls?: string[] }).markupCalls).toEqual(['text 1', 'constant']);
    click(document.querySelector('.next')!);
    await waitFor(() => expect(text('.text')).toBe('text 2'));
    expect((globalThis as { markupCalls?: string[] }).markupCalls).toEqual([
      'text 1',
      'constant',
      'text 2',
    ]);
    expect(document.querySelector('.constant')!.getAttribute('title')).toBe('constant');
  });

  it('shows the text and attribute of a component that the browser renders once they settle', async () => {
    await resume('markupHost', {});
    click(document.querySelector('.show')!);
    await waitFor(() =>
      expect(markupLoads().map((load) => load.key)).toEqual(['title 1', 'text 1']),
    );
    await settle('text 1', 'one');
    // The block holds the new body while the attribute still loads, as the server would.
    expect(document.querySelector('.text')).toBeNull();
    await settle('title 1', 'first');
    await waitFor(() => expect(text('.text')).toBe('one'));
    expect(document.querySelector('.text')!.getAttribute('title')).toBe('first');
  });

  it('keeps the text and attribute until a new promise of an update settles, and the latest wins', async () => {
    await resume('markupHost', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(markupLoads()).toHaveLength(2));
    await settle('text 1', 'one');
    await settle('title 1', 'first');
    await waitFor(() => expect(text('.text')).toBe('one'));
    click(document.querySelector('.next')!);
    await waitFor(() =>
      expect(markupLoads().map((load) => load.key)).toEqual(['title 2', 'text 2']),
    );
    click(document.querySelector('.next')!);
    await waitFor(() => expect(markupLoads()).toHaveLength(4));
    // The update keeps what shows while its promises load.
    expect(text('.text')).toBe('one');
    expect(document.querySelector('.text')!.getAttribute('title')).toBe('first');
    // The newer promises settle first, and the older ones that settle later write nothing.
    await settle('text 3', 'three');
    await settle('title 3', 'third');
    await waitFor(() => expect(text('.text')).toBe('three'));
    await settle('text 2', 'two');
    await settle('title 2', 'second');
    await new Promise((done) => setTimeout(done, 20));
    expect(text('.text')).toBe('three');
    expect(document.querySelector('.text')!.getAttribute('title')).toBe('third');
  });

  it('shows the #else of a #loading that the browser renders until the promises of its body settle', async () => {
    await resume('markupLoadingHost', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.fallback')).toBe('Loading'));
    expect(document.querySelector('.text')).toBeNull();
    await settle('text', 'body text');
    expect(document.querySelector('.text')).toBeNull();
    await settle('title', 'body title');
    await waitFor(() => expect(text('.text')).toBe('body text'));
    expect(document.querySelector('.text')!.getAttribute('title')).toBe('body title');
    expect(document.querySelector('.fallback')).toBeNull();
  });

  it('sends a rejection to the nearest #catch', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    await resume('markupTry', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(text('.caught')).toBe('Error: markup failed'));
    expect(document.querySelector('.show')).toBeNull();
  });

  it('writes a promise of a spread once it settles, in markup that the browser renders', async () => {
    await resume('markupSpread', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(markupLoads()).toHaveLength(2));
    await settle('spread', 'spread title');
    await settle('other', 'other title');
    await waitFor(() =>
      expect(document.querySelector('.spread')?.getAttribute('title')).toBe('spread title'),
    );
    expect(document.querySelector('.spread')!.getAttribute('lang')).toBe('en');
    // Two elements of one scope keep their own places.
    expect(document.querySelector('.other')!.getAttribute('title')).toBe('other title');
  });

  it('throws in development for a #for key that gives a promise', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    const failed: unknown[] = [];
    const onError = (event: Event): void => {
      failed.push((event as CustomEvent<{ error: unknown }>).detail.error);
    };
    window.addEventListener('brumate:error', onError);
    onTestFinished(() => window.removeEventListener('brumate:error', onError));
    await resume('markupKey', {});
    click(document.querySelector('.add')!);
    await waitFor(() => expect(failed.map(String).join('')).toContain('[BRM188]'));
  });

  it('shows a prop typed as a promise in the text of a component that the browser renders', async () => {
    await resume('promiseTextHost', {});
    click(document.querySelector('.show')!);
    await waitFor(() => expect(markupLoads()).toHaveLength(1));
    await settle('user', 'Ada');
    await waitFor(() => expect(text('.user')).toBe('Ada'));
  });
});

describe('a context without a provider in markup that the browser renders', () => {
  it.each([
    ['themedLater', 'theme'],
    ['themedStoreLater', 'theme-store'],
  ])('throws an error that names the key, for %s', async (name, key) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => errors.mockRestore());
    await resume(name, {});
    click(document.querySelector('.show')!);
    await waitFor(() => {
      const seen = errors.mock.calls.map((call) => call.map(String).join(' ')).join('\n');
      expect(seen).toContain(`The context "${key}" has no provider above this component`);
    });
  });
});

describe('a #template call that throws, inserted in a #try', () => {
  for (const name of [
    'constTemplateTryLater',
    'signalTemplateTryLater',
    'memoTemplateTryLater',
    'propTemplateTryLater',
  ]) {
    it(`catches the error of ${name} in the #try of its insert`, async () => {
      await resume(name, {});
      expect(texts('.caught')).toEqual([]);
      click(document.querySelector('.open')!);
      await waitFor(() => expect(texts('.caught')).toEqual(['Error: bad']));
      expect(texts('.a')).toEqual([]);
    });
  }

  it('catches a call that a signal holds when a click makes it throw', async () => {
    await resume('signalTemplateTryBad', {});
    expect(texts('.a')).toEqual(['2']);
    click(document.querySelector('.bad')!);
    await waitFor(() => expect(texts('.caught')).toEqual(['Error: bad']));
  });

  it('catches a call that a memo holds when a click makes it throw', async () => {
    await resume('memoTemplateTryBad', {});
    expect(texts('.a')).toEqual(['2']);
    click(document.querySelector('.bad')!);
    await waitFor(() => expect(texts('.caught')).toEqual(['Error: bad']));
  });

  it('catches a call that a parent passes as a prop when a click makes it throw', async () => {
    await resume('propTemplateTryBad', {});
    click(document.querySelector('.open')!);
    await waitFor(() => expect(texts('.a')).toEqual(['2']));
    click(document.querySelector('.bad')!);
    await waitFor(() => expect(texts('.caught')).toEqual(['Error: bad']));
  });

  for (const [form, page] of [
    ['a member of a signal', 'memberTemplateTryBad'],
    ['a ternary of a signal', 'ternaryTemplateTryBad'],
    ['a store from a context', 'contextTemplateTryBad'],
    ['the rest of the props', 'restTemplateTryBad'],
  ] as const) {
    it(`catches a call in ${form} when a click makes it throw`, async () => {
      await resume(page, {});
      await waitFor(() => expect(texts('.a')).toEqual(['2']));
      click(document.querySelector('.bad')!);
      await waitFor(() => expect(texts('.caught')).toEqual(['Error: bad']));
    });
  }
});
