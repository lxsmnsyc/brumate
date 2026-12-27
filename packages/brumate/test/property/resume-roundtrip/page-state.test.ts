// @vitest-environment happy-dom
/**
 * State values of a compiled page (RES-01, RES-02, RES-03, RES-05).
 *
 * The values of the state go through the path that a server takes: `compile` makes the page,
 * `render` writes the HTML and the state records (with `next`, `root`, `route`, `nonce`, `params`
 * and `build` as the render sets them), the document holds them, and the core reads them. The
 * values come out of the browser the same as they went in, whatever they hold
 * (website/docs/reference-serialization.md), shared references stay shared, and no record ends
 * its script (website/docs/page-format.md, "Attributes of records").
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { render } from '../../../src/runtime/server.ts';
import type { RenderOptions } from '../../../src/runtime/server.ts';
import { assertProperty } from '../support/run.ts';
import { resumeScripts } from './driver.ts';
import type { Resumed } from './driver.ts';
import { compilePage } from './page-source.ts';
import type { CompiledPage } from './page-source.ts';
import { arbitraryGraph, arbitraryHostileString, buildGraph, differences } from './values.ts';

/** The time that a property may take. `FC_RUNS=2000` needs minutes. */
const long = 3_600_000;

/** `first` is read by a handler, so it is a slot. `held` and `list` start from props and change. */
const source = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { first, second, items } = $props<{ first: unknown; second: unknown; items: unknown[] }>();
  let held = $signal(second);
  let list = $signal(items);
  let n = $signal(0);
</script>

<button class="use" onClick=(() => { n++; console.log(first, held, list); })>{n}</button>
<button class="grow" onClick=(() => (list = [...list, n]))>Grow</button>
<ul>
  #for (item, i of list by i) {
    <li><button class="item" onClick=(() => console.log(item, held))>{i}</button></li>
  }
</ul>
`;

interface Layout {
  first: number;
  held: number;
  list: number;
}

let compiled: CompiledPage;
let layout: Layout;
let page: Resumed | undefined;

type Props = { first: unknown; second: unknown; items: unknown[] };

/** Renders the page and resumes it. */
async function open(props: Props, options: RenderOptions = {}): Promise<Resumed> {
  const { html, state, pending } = await render(
    compiled.server.default as never,
    props as never,
    options,
  );
  // The records that settle promises and stream bodies come after the page.
  const later: string[] = [];
  for await (const chunk of pending) {
    later.push(chunk);
  }
  return resumeScripts([state, ...later], html);
}

beforeAll(async () => {
  compiled = await compilePage('Values', source);
  // The slots of the root scope are in the order of the plan, which the test reads once.
  const probe = { first: 'F-1', second: 'S-2', items: ['I-3'] };
  const resumed = await open(probe);
  const root = [...resumed.scopes.values()].find((scope) => scope.m === compiled.id)!;
  layout = {
    first: root.s.indexOf('F-1'),
    held: root.s.indexOf('S-2'),
    list: root.s.findIndex((value) => Array.isArray(value) && value[0] === 'I-3'),
  };
  resumed.stop();
  if (!Object.values(layout).every((index) => index >= 0)) {
    throw new Error(`The probe did not find the slots: ${JSON.stringify(layout)}`);
  }
});

afterEach(() => {
  page?.stop();
  page = undefined;
});

afterAll(() => compiled.remove());

/** The props of a graph: the roots are the list, the first prop and, by the last root, the held value. */
function propsOf(graph: Parameters<typeof buildGraph>[0]): { values: unknown[]; props: Props } {
  const values = buildGraph(graph);
  return { values, props: { first: values, second: values.at(-1), items: values } };
}

function rootOf(resumed: Resumed): { s: unknown[]; id: number | string } {
  return [...resumed.scopes.values()].find((scope) => scope.m === compiled.id)!;
}

describe('state values of a compiled page', () => {
  it(
    'RES-01, RES-02: the values of props and signals are the same after the round trip, and shared ones stay one',
    async () => {
      await assertProperty(arbitraryGraph(), async (graph) => {
        page?.stop();
        const { values, props } = propsOf(graph);
        page = await open(props);
        const { s } = rootOf(page);
        // The list is the first prop and the list signal: one array, and its last item is `held`.
        expect(
          differences(
            [s[layout.first], s[layout.held], s[layout.list]],
            [values, values.at(-1), values],
          ),
        ).toBeUndefined();
      });
    },
    long,
  );

  it(
    'RES-05: the item of each scope of a #for is the item of the list that the page read',
    async () => {
      await assertProperty(arbitraryGraph(), async (graph) => {
        page?.stop();
        const { values, props } = propsOf(graph);
        page = await open(props);
        const root = rootOf(page);
        const read = root.s[layout.list] as unknown[];
        const rows = [...page.scopes.values()]
          .filter((scope) => scope.p?.id === root.id)
          .toSorted((a, b) => Number(a.id) - Number(b.id));
        expect(rows.length).toBe(values.length);
        expect(rows.filter((row, index) => !Object.is(row.i, read[index]))).toEqual([]);
        expect(
          differences(
            rows.map((row) => row.i),
            values,
          ),
        ).toBeUndefined();
      });
    },
    long,
  );

  it(
    'RES-01: a Request and a Response keep their method, URL, status, headers and body',
    async () => {
      const text = arbitraryHostileString();
      const web = fc.record({
        path: fc.constantFrom('a', 'b/c', '?q=1'),
        method: fc.constantFrom('POST', 'PUT', 'PATCH'),
        body: text,
        status: fc.constantFrom(200, 201, 404, 500),
        header: fc.constantFrom('a', 'b</script>', '<!--'),
      });
      await assertProperty(web, async (value) => {
        page?.stop();
        const request = new Request(`http://localhost/${value.path}`, {
          method: value.method,
          body: value.body,
          headers: { 'x-a': value.header },
        });
        const response = new Response(value.body, {
          status: value.status,
          headers: { 'x-a': value.header },
        });
        page = await open({ first: [request, response], second: 1, items: [] });
        const [read, answer] = rootOf(page).s[layout.first] as [Request, Response];
        expect(read.method).toBe(value.method);
        expect(read.url).toBe(request.url);
        expect(read.headers.get('x-a')).toBe(value.header);
        expect(await read.text()).toBe(await request.text());
        expect(answer.status).toBe(value.status);
        expect(answer.headers.get('x-a')).toBe(value.header);
        expect(await answer.text()).toBe(await response.text());
      });
    },
    long,
  );

  it('RES-01: a value that the format does not hold fails the render with an error, before any record', async () => {
    // `ReadableStream` is not here: it holds its record open until the stream ends, so a check
    // would wait for it. Regular expressions are not written or read (reference-serialization).
    class Local {
      value = 1;
    }
    const unsupported = [Symbol('x'), /a/g, () => 1, new Local(), new WeakMap()];
    for (const value of unsupported) {
      // oxlint-disable-next-line no-await-in-loop -- One value at a time.
      await expect(
        render(compiled.server.default as never, { first: value, second: 1, items: [] } as never),
      ).rejects.toThrow(/cannot be (sent to the browser|parsed)/);
    }
  });

  it(
    'RES-03: the state of a page is scripts with no `<`, whatever the strings in it',
    async () => {
      await assertProperty(arbitraryGraph({ binary: false }), async (graph) => {
        const { props } = propsOf(graph);
        const { state } = await render(compiled.server.default as never, props as never);
        const holder = document.createElement('div');
        holder.innerHTML = state;
        expect(holder.children.length).toBeGreaterThan(0);
        for (const script of holder.children) {
          expect(script.tagName).toBe('SCRIPT');
          expect(script.textContent!.includes('<')).toBe(false);
        }
        expect(holder.childNodes.length).toBe(holder.children.length);
      });
    },
    long,
  );

  it(
    'RES-03: a record of any value has no `</`, no `<!` and no `<script`',
    async () => {
      await assertProperty(arbitraryGraph(), async (graph) => {
        const { props } = propsOf(graph);
        const { state } = await render(compiled.server.default as never, props as never);
        const holder = document.createElement('div');
        holder.innerHTML = state;
        expect(holder.childNodes.length).toBe(holder.children.length);
        for (const script of holder.children) {
          const text = script.textContent!;
          expect(script.tagName).toBe('SCRIPT');
          expect(text.includes('</')).toBe(false);
          expect(text.includes('<!')).toBe(false);
          expect(text.toLowerCase().includes('<script')).toBe(false);
        }
      });
    },
    long,
  );

  it(
    'RES-03: the attributes that a render sets on its records read back as they were set',
    async () => {
      const text = arbitraryHostileString();
      const options = fc.record({
        nonce: text,
        build: text,
        route: text,
        params: fc.dictionary(fc.constantFrom('a', 'b', 'c'), text),
      });
      await assertProperty(options, async (value) => {
        const { state } = await render(
          compiled.server.default as never,
          { first: 1, second: 2, items: [] } as never,
          value as RenderOptions,
        );
        const holder = document.createElement('div');
        holder.innerHTML = state;
        expect(holder.childNodes.length).toBe(holder.children.length);
        const first = holder.firstElementChild!;
        // The render sets the number above every ID, which the state of a made-up page has not.
        expect(first.hasAttribute('b-next')).toBe(true);
        const allowed = new Set([
          'nonce',
          'b-state',
          'b-scopes',
          'b-next',
          'b-route',
          'b-params',
          'b-build',
          'b-root',
        ]);
        expect(first.getAttributeNames().filter((name) => !allowed.has(name))).toEqual([]);
        expect(first.getAttribute('nonce')).toBe(value.nonce);
        expect(first.getAttribute('b-build')).toBe(value.build);
        expect(first.getAttribute('b-route')).toBe(value.route);
        expect(JSON.parse(first.getAttribute('b-params')!)).toEqual(value.params);
      });
    },
    long,
  );
});
