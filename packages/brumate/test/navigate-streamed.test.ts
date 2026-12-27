// @vitest-environment happy-dom
// Client navigation to a page with `#loading` bodies that stream, rendered by the real server. The
// root component renders no `<html>`, so the response has no `</html>` to end the first render.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { compile } from '../src/index.ts';
import { navigate } from '../src/runtime/navigate.ts';
import { renderToStream } from '../src/runtime/server.ts';
import type { Component } from '../src/runtime/server.ts';

const output = resolve(import.meta.dirname, '.output/navigate-streamed');

/** A page with a `#loading` for each of `first` and `second`, and one inside the other. */
const PAGES = {
  Single: `#loading (a) {
  <p class="a">{a}</p>
} #else {
  <i class="wait">wait</i>
}`,
  Pair: `#loading (a) {
  <p class="a">{a}</p>
} #else {
  <i class="wait">wait</i>
}
#loading (b) {
  <p class="b">{b}</p>
} #else {
  <i class="wait">wait</i>
}`,
  Nested: `#loading (a) {
  <p class="a">{a}</p>
  #loading (b) {
    <p class="b">{b}</p>
  } #else {
    <i class="wait">wait</i>
  }
} #else {
  <i class="wait">wait</i>
}`,
};

type Name = keyof typeof PAGES;

interface Settle {
  resolve: (value: string) => void;
  reject: (error: Error) => void;
}

beforeAll(() => {
  rmSync(output, { recursive: true, force: true });
  mkdirSync(output, { recursive: true });
  for (const [name, markup] of Object.entries(PAGES)) {
    const source = `<script>
  import { $memo, $props } from 'brumate/signals';

  const { first, second } = $props<{ first: Promise<string>; second: Promise<string> }>();
  const a = $memo(first);
  const b = $memo(second);
</script>

<h1>${name}</h1>
${markup}
`;
    const { server } = compile(source, { filename: `${name}.brm` });
    writeFileSync(join(output, `${name}.ts`), server);
  }
});

afterAll(() => {
  rmSync(output, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML = '';
  history.replaceState({}, '', '/');
});

function waitTick(): Promise<void> {
  return new Promise((done) => setTimeout(done, 10));
}

async function load(name: Name): Promise<{ default: Component<object> }> {
  return import(pathToFileURL(join(output, `${name}.ts`)).href);
}

/** A promise with the functions that settle it. */
function defer(): Settle & { promise: Promise<string> } {
  let settle!: Settle;
  const promise = new Promise<string>((done, fail) => {
    settle = { resolve: done, reject: fail };
  });
  return { ...settle, promise };
}

/** Renders a page on the server, and keeps its promises for the test to settle. */
async function render(name: Name): Promise<{ response: Response; first: Settle; second: Settle }> {
  const module = await load(name);
  const first = defer();
  const second = defer();
  const stream = renderToStream(
    module.default,
    { first: first.promise, second: second.promise },
    // The DOM of the tests drops the comments of a page with no `<body>` tag, unlike a browser.
    { base: 0, onError: () => {}, start: '<body>' },
  );
  runScripts();
  const response = new Response(stream.pipeThrough(new TextEncoderStream()), {
    headers: { 'content-type': 'text/html' },
  });
  return { response, first, second };
}

/** Navigates to a page whose response is `response`. */
function visit(url: string, response: Response): Promise<void> {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => response),
  );
  return navigate({ url, push: true, leave: async () => {}, enter: () => {} });
}

/**
 * Runs each script that navigation adds, as a browser does: the DOM of the tests runs none. The
 * state records are left out, because they need the client code of the page.
 */
function runScripts(): void {
  const replaceWith = HTMLScriptElement.prototype.replaceWith;
  vi.spyOn(HTMLScriptElement.prototype, 'replaceWith').mockImplementation(function (
    this: HTMLScriptElement,
    ...nodes
  ) {
    replaceWith.apply(this, nodes);
    const script = nodes[0] as HTMLScriptElement;
    if (!script.hasAttribute('b-state')) {
      // A global eval, so the functions of the first swap script stay.
      // oxlint-disable-next-line no-eval -- The swap code from the server.
      (0, eval)(script.textContent!);
    }
  });
}

function readTexts(selector: string): (string | null)[] {
  const found: (string | null)[] = [];
  for (const element of document.body.querySelectorAll(selector)) {
    found.push(element.textContent);
  }
  return found;
}

function resolveLater(): Promise<string> {
  return new Promise((done) => setTimeout(() => done('one'), 5));
}

/** Collects the errors that the page reports. */
function listen(): unknown[] {
  const errors: unknown[] = [];
  vi.spyOn(console, 'error').mockImplementation((error) => errors.push(error));
  return errors;
}

describe('navigation to a page that streams', () => {
  it('shows the fallback at once, then the body', async () => {
    const errors = listen();
    const { response, first, second } = await render('Single');
    second.resolve('unused');
    const done = visit('/single', response);
    await waitTick();
    expect(readTexts('.wait')).toEqual(['wait']);
    first.resolve('one');
    await done;
    expect(readTexts('.a')).toEqual(['one']);
    expect(readTexts('.wait')).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('marks the end of the first render only when the response goes on without `</html>`', async () => {
    const module = await load('Single');
    async function read(start: string, end: string, value: Promise<string>): Promise<string> {
      const stream = renderToStream(
        module.default,
        { first: value, second: value },
        { base: 0, start, end },
      );
      return new Response(stream.pipeThrough(new TextEncoderStream())).text();
    }
    expect(await read('<body>', '', resolveLater())).toContain('<!--b-page-end-->');
    expect(await read('<html><body>', '</body></html>', resolveLater())).not.toContain(
      '<!--b-page-end-->',
    );
  });

  it('shows two bodies that settle in reverse order', async () => {
    const errors = listen();
    const { response, first, second } = await render('Pair');
    const done = visit('/pair', response);
    await waitTick();
    expect(readTexts('.wait')).toEqual(['wait', 'wait']);
    second.resolve('two');
    await waitTick();
    first.resolve('one');
    await done;
    expect(readTexts('.a, .b')).toEqual(['one', 'two']);
    expect(readTexts('.wait')).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('shows a body inside a body', async () => {
    const errors = listen();
    const { response, first, second } = await render('Nested');
    const done = visit('/nested', response);
    await waitTick();
    second.resolve('two');
    await waitTick();
    first.resolve('one');
    await done;
    expect(readTexts('.a, .b')).toEqual(['one', 'two']);
    expect(readTexts('.wait')).toEqual([]);
    expect(errors).toEqual([]);
  });

  it('keeps the fallback of a body whose promise rejects, with its record', async () => {
    const errors = listen();
    const { response, first, second } = await render('Pair');
    const done = visit('/rejects', response);
    await waitTick();
    first.reject(new Error('no'));
    second.resolve('two');
    await done;
    expect(readTexts('.wait')).toEqual(['wait']);
    expect(readTexts('.b')).toEqual(['two']);
    // The record of the failure is in the page, so the body is not reported as lost.
    expect(document.body.querySelectorAll('script[b-fail]')).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it('keeps the mark in the content of a page with `</html>`', async () => {
    const script = '<script type="text/plain">"<!--b-page-end-->"</script>';
    const response = new Response(
      `<!doctype html><html><body>${script}<p class="home">home</p></body></html>`,
      { headers: { 'content-type': 'text/html' } },
    );
    await visit('/marked', response);
    expect(readTexts('.home')).toEqual(['home']);
  });

  it('drops the body when the user goes back before it arrives', async () => {
    const errors = listen();
    const slow = await render('Single');
    slow.second.resolve('unused');
    const left = visit('/single', slow.response);
    await waitTick();
    expect(readTexts('.wait')).toEqual(['wait']);
    const back = new Response('<p class="home">home</p>', {
      headers: { 'content-type': 'text/html' },
    });
    await visit('/', back);
    slow.first.resolve('late');
    await left;
    await waitTick();
    expect(readTexts('.home')).toEqual(['home']);
    expect(readTexts('.a, .wait')).toEqual([]);
    expect(document.body.querySelector('template')).toBeNull();
    expect(errors).toEqual([]);
  });
});
