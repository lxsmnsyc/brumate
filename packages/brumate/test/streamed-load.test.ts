// @vitest-environment happy-dom
// A `$client` trigger or an event in a body that streams in can come before the state record of
// the body. These tests run the scripts of the stream one by one, with the microtasks between
// them, as a browser does.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { render, renderToStream } from '../src/runtime/server.ts';
import { idle, waitForLastCore, watchCore } from './property/support/idle.ts';
import {
  prepareFiles,
  releaseFiles,
  resetGlobals,
} from './property/scope-lifetimes/async-pages.ts';
import type { Prepared } from './property/block-machines/harness.ts';

const LEAF = `<script>
  import { $client, $props, $signal } from 'brumate/signals';

  const { name, value } = $props<{ name: string; value: string }>();
  let clicks = $signal(0);

  function note(entry: string): void {
    ((globalThis as any).scopeLog ??= []).push(entry);
  }

  $client(() => {
    note(\`load:\${name}\`);
    return () => note(\`clean:\${name}\`);
  }, 'load');
  $client(() => note(\`idle:\${name}\`), 'idle');
  $client(() => note(\`visible:\${name}\`));
</script>

<button class="leaf" onClick=(() => clicks++)>{clicks}</button>
<i>{value}</i>
`;

const LATER = `export function later(ms: number): Promise<{ name: string }> {
  return new Promise((done) => setTimeout(done, ms, { name: 'v' + ms }));
}
`;

const BODIES: Record<string, { markup: string; names: string[] }> = {
  loading: {
    markup: '#loading (first) { <Leaf name="a" value=first.name /> } #else { <p>wait</p> }',
    names: ['a'],
  },
  'two bodies that settle in reverse order': {
    markup: `#loading (slow) { <Leaf name="a" value=slow.name /> } #else { <p>wait</p> }
#loading (first) { <Leaf name="b" value=first.name /> } #else { <p>wait</p> }`,
    names: ['a', 'b'],
  },
  'a nested `#loading`': {
    markup: `#loading (first) {
  <Leaf name="a" value=first.name />
  #loading (slow) { <Leaf name="b" value=slow.name /> } #else { <p>wait</p> }
} #else { <p>wait</p> }`,
    names: ['a', 'b'],
  },
  'a `#portal` in a body': {
    markup:
      '#loading (first) { #portal { <Leaf name="a" value=first.name /> } } #else { <p>wait</p> }',
    names: ['a'],
  },
};

// No body of this one streams.
const PLAIN = '<Leaf name="a" value="plain" />';

const DEFER = '#defer { <Leaf name="a" value="deferred" /> } #else { <p>wait</p> }';

// `closes` puts the bodies in an `#if` that the button closes. A `#defer` block cannot be in one.
function page(markup: string, closes = true): string {
  const block = `<div>\n${markup}\n</div>`;
  return `<script>
  import { $memo, $signal } from 'brumate/signals';
  import { later } from './later.ts';
  import Leaf from './Leaf.brm';

  let show = $signal(true);
  const first = $memo(later(1));
  const slow = $memo(later(30));
</script>

<html>
<head><title>page</title></head>
<body>
<button class="toggle" onClick=(() => (show = false))>Hide</button>
<a class="home" href="/home">home</a>
${closes ? `#if (show) {\n${block}\n}` : block}
</body>
</html>
`;
}

const HOME = `<html>
<head><title>home</title></head>
<body><a class="go" href="/">go</a></body>
</html>
`;

const prepared = new Map<string, Prepared>();

beforeAll(() => {
  const markups = [
    ...Object.entries(BODIES).map(([name, body]) => [name, body.markup]),
    ['defer', DEFER],
    ['plain', PLAIN],
  ];
  for (const [name, markup] of markups) {
    prepared.set(
      name!,
      prepareFiles('streamed-load', {
        'Page.brm': page(markup!, name !== 'defer'),
        'Leaf.brm': LEAF,
        'Home.brm': HOME,
        'later.ts': LATER,
      }),
    );
  }
});

afterAll(() => {
  for (const entry of prepared.values()) {
    releaseFiles(entry);
  }
});

let stop: (() => void) | undefined;

afterEach(async () => {
  stop?.();
  stop = undefined;
  await waitForLastCore();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  const holder = globalThis as { $bN?: number; $bQ?: unknown; $brm?: unknown; $bL?: unknown };
  delete holder.$bN;
  delete holder.$bQ;
  delete holder.$brm;
  delete holder.$bL;
  delete (document as { readyState?: unknown }).readyState;
  resetGlobals();
});

function log(): string[] {
  return (globalThis as { scopeLog?: string[] }).scopeLog ?? [];
}

function turn(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

function file(entry: Prepared, name: string): string {
  return pathToFileURL(join(entry.dir, name)).href;
}

/** The chunks of the stream of a component: the first render, then what resolves later. */
async function chunks(entry: Prepared, name = 'Page'): Promise<string[]> {
  const module = await import(/* @vite-ignore */ file(entry, `${name}.brm.ts`));
  const parts: string[] = [];
  for await (const part of renderToStream(module.default, {})) {
    parts.push(part);
  }
  return parts;
}

/** Runs an inline script, as the browser does when it is inserted or parsed. */
function run(script: Element): void {
  if (script.nodeName !== 'SCRIPT' || script.hasAttribute('type')) {
    return;
  }
  Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
  try {
    // oxlint-disable-next-line no-eval -- The script is from the server.
    (0, eval)(script.textContent!);
  } finally {
    delete (document as { currentScript?: unknown }).currentScript;
  }
}

/** Puts the first chunk of a page into the document and runs its scripts. */
function open(html: string): void {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.body.innerHTML = parsed.body.innerHTML;
  for (const script of document.body.querySelectorAll('script')) {
    run(script);
  }
}

/** Drains the microtasks, as the browser does between two scripts that it parses. */
async function checkpoint(): Promise<void> {
  for (let i = 0; i < 50; i++) {
    // oxlint-disable-next-line no-await-in-loop -- Each turn runs what the one before queued.
    await undefined;
  }
}

/** Appends a chunk node by node in one task, with the microtasks after each one. */
async function append(html: string, between?: (node: Element) => void): Promise<void> {
  const template = document.createElement('template');
  template.innerHTML = html;
  for (const node of Array.from(template.content.childNodes) as Element[]) {
    document.body.append(node);
    run(node);
    // oxlint-disable-next-line no-await-in-loop -- The parser adds the next node after these.
    await checkpoint();
    between?.(node);
  }
  // The next chunk comes in a later task.
  await turn();
}

/** Starts a loader of the modules of a page. `serial` holds its core until the test settles it. */
type Start = (serial?: () => Promise<object>) => () => void;

async function start(entry: Prepared, navigate = false, begin?: (start: Start) => void) {
  // The triggers run as soon as they can.
  vi.stubGlobal('requestIdleCallback', (fn: () => void) => queueMicrotask(fn));
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(private readonly found: (records: { isIntersecting: boolean }[]) => void) {}
      observe(): void {
        queueMicrotask(() => this.found([{ isIntersecting: true }]));
      }
      disconnect(): void {}
    },
  );
  vi.resetModules();
  const loader = await import('../src/runtime/loader.ts');
  const launch: Start = (serial) => {
    stop = loader.start({
      navigate,
      serial,
      load: (id) => import(/* @vite-ignore */ file(entry, `${entry.ids.get(id)}.client.ts`)),
    });
    return stop;
  };
  if (begin) {
    begin(launch);
  } else {
    launch();
  }
  await watchCore();
  // A test that holds the core waits for it itself.
  if (!begin) {
    await idle();
  }
  return launch;
}

/** The browser reads the document until its stream ends. */
function parsing(): () => void {
  Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'loading' });
  return () => {
    delete (document as { readyState?: unknown }).readyState;
    document.dispatchEvent(new Event('DOMContentLoaded', { bubbles: true }));
  };
}

async function expectRan(names: string[], closes = true): Promise<void> {
  await idle();
  const expected = names.flatMap((name) => [`idle:${name}`, `load:${name}`, `visible:${name}`]);
  expect(log().toSorted()).toEqual(expected.toSorted());
  if (!closes) {
    return;
  }
  document.querySelector<HTMLElement>('.toggle')!.click();
  await idle();
  expect(
    log()
      .filter((item) => item.startsWith('clean:'))
      .toSorted(),
  ).toEqual(names.map((name) => `clean:${name}`));
}

/** The console errors of the run, which the core also uses for the errors of handlers. */
function watchErrors(): unknown[][] {
  const errors: unknown[][] = [];
  vi.spyOn(console, 'error').mockImplementation((...args) => void errors.push(args));
  return errors;
}

/**
 * Answers each request of a navigation with a stream that the test writes. The signal does not
 * stop it, as it does not stop a page that loaded early.
 */
function stubNavigation(): ReadableStreamDefaultController<Uint8Array>[] {
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  vi.stubGlobal('fetch', async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        streams.push(controller);
      },
    });
    return new Response(body, { headers: { 'content-type': 'text/html' } });
  });
  // A script that the navigation inserts runs at once, as in a browser.
  const replaceWith = Element.prototype.replaceWith;
  vi.spyOn(HTMLElement.prototype, 'replaceWith').mockImplementation(function (
    this: HTMLElement,
    ...nodes
  ) {
    replaceWith.apply(this, nodes);
    for (const node of nodes) {
      if (typeof node !== 'string') {
        run(node as Element);
      }
    }
  });
  return streams;
}

function pause(): Promise<void> {
  return new Promise((done) => setTimeout(done, 20));
}

async function send(
  stream: ReadableStreamDefaultController<Uint8Array>,
  part: string,
): Promise<void> {
  stream.enqueue(new TextEncoder().encode(part));
  await pause();
}

/** The part of a chunk that swaps the body in, without its state record. */
function splitRecord(chunk: string): [swap: string, record: string] {
  const at = chunk.lastIndexOf('<script b-state');
  return [chunk.slice(0, at), chunk.slice(at)];
}

describe('a `$client` trigger before the state record of its body', () => {
  for (const [name, body] of Object.entries(BODIES)) {
    it(`runs once, with its cleanup: ${name}`, async () => {
      const errors = watchErrors();
      const entry = prepared.get(name)!;
      const [first, ...rest] = await chunks(entry);
      const done = parsing();
      open(first!);
      await start(entry);
      for (const chunk of rest) {
        // oxlint-disable-next-line no-await-in-loop -- Chunks arrive in order.
        await append(chunk);
      }
      done();
      await expectRan(body.names);
      expect(errors).toEqual([]);
    });
  }

  it('runs once, with its cleanup: a `#defer` body in the response of the page', async () => {
    const errors = watchErrors();
    const entry = prepared.get('defer')!;
    const module = await import(/* @vite-ignore */ file(entry, 'Page.brm.ts'));
    const parts = await chunks(entry);
    const template = /<template b-b="([^"]+)" b-defer="visible:([\d.]+):(\d+)"/.exec(parts[0]!)!;
    const [, at, boundary, base] = template as unknown as [string, string, string, string];
    const body = await render(
      module.default,
      {},
      { defer: { boundary: Number(boundary), at }, base: Number(base) },
    );
    const done = parsing();
    open(parts[0]!.replace(template[0], `${template[0]} b-hole`));
    await start(entry);
    for await (const chunk of body.pending) {
      await append(chunk);
    }
    done();
    await expectRan(['a'], false);
    expect(errors).toEqual([]);
  });

  it('runs once while the swap waits for a stylesheet, which holds the record', async () => {
    const errors = watchErrors();
    const entry = prepared.get('loading')!;
    const [first, ...rest] = await chunks(entry);
    open(first!);
    await start(entry);
    // As `$bS` does while it waits: the records wait in `$bQ`, after the page has parsed.
    const holder = globalThis as { $bN?: number; $bQ?: unknown[]; $brm?: unknown[] };
    const held: unknown[] = [];
    holder.$bN = 1;
    holder.$bQ = held;
    for (const chunk of rest) {
      await append(chunk);
    }
    expect(log()).toEqual([]);
    holder.$bN = 0;
    delete holder.$bQ;
    holder.$brm!.push(...held);
    await expectRan(['a']);
    expect(errors).toEqual([]);
  });

  it('runs an event that comes before the record', async () => {
    const errors = watchErrors();
    const entry = prepared.get('loading')!;
    const [first, ...rest] = await chunks(entry);
    const done = parsing();
    open(first!);
    await start(entry);
    let clicked = false;
    for (const chunk of rest) {
      await append(chunk, () => {
        const button = document.querySelector<HTMLElement>('button.leaf');
        if (button && !clicked) {
          clicked = true;
          button.click();
        }
      });
    }
    done();
    await idle();
    expect(clicked).toBe(true);
    expect(document.querySelector('button.leaf')!.textContent).toBe('1');
    expect(errors).toEqual([]);
  });

  it('runs once in a body that streams in after a navigation', async () => {
    const errors = watchErrors();
    const entry = prepared.get('loading')!;
    const parts = await chunks(entry);
    open((await chunks(entry, 'Home')).join(''));
    await start(entry, true);
    const streams = stubNavigation();
    document.querySelector<HTMLElement>('.go')!.click();
    await vi.waitFor(() => expect(streams).toHaveLength(1));
    for (const part of parts) {
      // oxlint-disable-next-line no-await-in-loop -- The navigation reads each chunk alone.
      await send(streams[0]!, part);
    }
    streams[0]!.close();
    await pause();
    await expectRan(['a']);
    expect(errors).toEqual([]);
  });

  it('runs once after a restart while its handler waits', async () => {
    const errors = watchErrors();
    const entry = prepared.get('loading')!;
    const [first, ...rest] = await chunks(entry);
    const done = parsing();
    open(first!);
    const launch = await start(entry);
    const [swap, record] = splitRecord(rest.join(''));
    await append(swap);
    expect(log()).toEqual([]);
    stop!();
    launch();
    await idle();
    await append(record);
    done();
    await expectRan(['a']);
    expect(errors).toEqual([]);
  });

  it('runs once after a restart before the core loads', async () => {
    const errors = watchErrors();
    const entry = prepared.get('loading')!;
    const [first, ...rest] = await chunks(entry);
    const done = parsing();
    open(first!);
    const [swap, record] = splitRecord(rest.join(''));
    await append(swap);
    const settlers: (() => void)[] = [];
    function held(): Promise<object> {
      return new Promise((settle) => settlers.push(() => settle({})));
    }
    await start(entry, false, (launch) => {
      launch(held)();
      launch(held);
    });
    for (const settle of settlers) {
      settle();
    }
    await idle();
    await append(record);
    done();
    await expectRan(['a']);
    expect(errors).toEqual([]);
  });

  it('runs once after a restart before the core loads, in a build with no streams', async () => {
    vi.stubGlobal('__BRUMATE_HAS_STREAMS__', false);
    const errors = watchErrors();
    const entry = prepared.get('plain')!;
    open((await chunks(entry)).join(''));
    const settlers: (() => void)[] = [];
    function held(): Promise<object> {
      return new Promise((settle) => settlers.push(() => settle({})));
    }
    await start(entry, false, (launch) => {
      launch(held)();
      launch(held);
    });
    for (const settle of settlers) {
      settle();
    }
    await expectRan(['a']);
    expect(errors).toEqual([]);
  });

  it('runs the waiting events in their order, and one on a ready element before them', async () => {
    const errors = watchErrors();
    const entry = prepared.get('loading')!;
    const [first, ...rest] = await chunks(entry);
    const done = parsing();
    open(first!);
    await start(entry);
    const [swap, record] = splitRecord(rest.join(''));
    await append(swap);
    const { waiting } = await import('../src/runtime/client/handlers.ts');
    const before = waiting.length;
    const button = document.querySelector<HTMLElement>('button.leaf')!;
    button.click();
    button.click();
    await turn();
    expect(waiting.length).toBe(before + 2);
    // A button of the page, whose scope is there, does not wait.
    document.querySelector<HTMLElement>('.toggle')!.click();
    await idle();
    expect(document.querySelector('button.leaf')).toBe(null);
    await append(record);
    done();
    await idle();
    // Their element left the page, so they do nothing.
    expect(waiting).toEqual([]);
    expect(log()).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('drops the waiting handlers of a loader that stops', async () => {
    const errors = watchErrors();
    const entry = prepared.get('loading')!;
    const [first, ...rest] = await chunks(entry);
    const done = parsing();
    open(first!);
    await start(entry);
    const [swap, record] = splitRecord(rest.join(''));
    await append(swap);
    document.querySelector<HTMLElement>('button.leaf')!.click();
    stop!();
    await turn();
    await append(record);
    done();
    await turn();
    const { waiting } = await import('../src/runtime/client/handlers.ts');
    expect(waiting).toEqual([]);
    expect(log()).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('reports a missing scope once no record can come', async () => {
    const errors = watchErrors();
    const entry = prepared.get('loading')!;
    const [first, ...rest] = await chunks(entry);
    const done = parsing();
    open(first!);
    await start(entry);
    await append(splitRecord(rest.join(''))[0]);
    expect(errors).toEqual([]);
    // The stream ends without the record.
    done();
    await idle();
    expect(errors.length).toBeGreaterThan(0);
  });

  it('reports nothing when a navigation leaves a page that still streams', async () => {
    const errors = watchErrors();
    const entry = prepared.get('loading')!;
    const parts = await chunks(entry);
    const home = (await chunks(entry, 'Home')).join('');
    open(home);
    await start(entry, true);
    const streams = stubNavigation();
    document.querySelector<HTMLElement>('.go')!.click();
    await vi.waitFor(() => expect(streams).toHaveLength(1));
    const [swap] = splitRecord(parts.slice(1).join(''));
    await send(streams[0]!, parts[0]!);
    // The navigation holds the last node of a chunk back, so a comment follows the swap.
    await send(streams[0]!, `${swap}<!----> `);
    expect(document.querySelector('button.leaf')).not.toBe(null);
    const page = globalThis as { $bL?: number };
    expect(page.$bL).toBe(1);
    // As the back button, while the first stream stays open.
    history.pushState({}, '', '/home');
    dispatchEvent(new PopStateEvent('popstate'));
    await vi.waitFor(() => expect(streams).toHaveLength(2));
    await send(streams[1]!, home);
    streams[1]!.close();
    await pause();
    await idle();
    expect(page.$bL).toBe(0);
    expect(log()).toEqual([]);
    expect(errors).toEqual([]);
  });
});
