import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as fc from 'fast-check';
import { compileSource } from '../support/page.ts';
import { render } from '../../../src/runtime/server.ts';
import type { RenderOptions, RenderResult } from '../../../src/runtime/server.ts';

const root = resolve(import.meta.dirname, '../../.output/property-streaming');
/** The gate of a memo that two or more bodies read. */
export const SHARED = 100;
/** The gate of a memo that nothing reads. */
export const UNUSED = 200;

/** A `#loading` body. Its memo waits for the gate `id`. */
export interface Body {
  id: number;
  /** Reads the memo that waits for `SHARED`. */
  shared: boolean;
  /** Reads a memo that reads the memo of `SHARED` and awaits nothing else. */
  chained: boolean;
  /** Wraps the body in `#try`, with a `#catch` body. */
  guarded: boolean;
  /** The `#try` body opens its `#loading` block and then throws, so the `#catch` shows. Only for a guarded leaf. */
  throws: boolean;
  children: Body[];
}

function usesChained(spec: PageSpec): boolean {
  function visit(body: Body): boolean {
    return body.chained || body.children.some(visit);
  }
  return spec.bodies.some(visit);
}

/** A page: bodies in a row, nested with their children. */
export interface PageSpec {
  bodies: Body[];
}

/** A run of the page: which gates open before the render, and the order of the others. */
export interface Schedule {
  /** The gates that open before the render starts. */
  early: number[];
  /** The gates that open while the page streams, in order. */
  late: number[];
  /** The gates that reject instead of opening. */
  failing: number[];
}

/** The ids of the bodies of the page, in document order, with the shared gates the page reads. */
export function gatesOf(spec: PageSpec): number[] {
  const ids: number[] = [];
  let shared = false;
  function visit(body: Body): void {
    ids.push(body.id);
    shared ||= body.shared || body.chained;
    for (const child of body.children) {
      visit(child);
    }
  }
  for (const body of spec.bodies) {
    visit(body);
  }
  if (shared) {
    ids.push(SHARED);
  }
  return ids;
}

function arbitraryBodies(): fc.Arbitrary<PageSpec> {
  type Shape = { shared: boolean; chained: boolean; guarded: boolean; children: Shape[] };
  const { shape } = fc.letrec<{ shape: Shape }>((tie) => ({
    shape: fc.record({
      shared: fc.boolean(),
      chained: fc.boolean(),
      guarded: fc.boolean(),
      children: fc.oneof(
        { depthSize: 'small', withCrossShrink: true },
        fc.constant([] as Shape[]),
        fc.array(tie('shape') as fc.Arbitrary<Shape>, { maxLength: 2 }),
      ),
    }),
  }));
  return fc.array(shape, { minLength: 1, maxLength: 3 }).map((shapes) => {
    // Number the bodies in document order.
    let next = 0;
    function number(shape: Shape): Body {
      const id = next++;
      return { ...shape, throws: false, id, children: shape.children.map(number) };
    }
    return { bodies: shapes.map(number) };
  });
}

/** Pages of `#loading` bodies, nested and side by side. At most about 9 bodies. */
export function arbitraryPage(): fc.Arbitrary<PageSpec> {
  return arbitraryBodies().filter((spec) => countBodies(spec) <= 8);
}

function countBodies(spec: PageSpec): number {
  let count = 0;
  function visit(body: Body): void {
    count++;
    body.children.forEach(visit);
  }
  spec.bodies.forEach(visit);
  return count;
}

/** Pages where some leaf bodies are `#try` bodies that throw after their `#loading` block opened. */
export function arbitraryThrowPage(): fc.Arbitrary<PageSpec> {
  return arbitraryPage().chain((spec) =>
    fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }).map((flags) => {
      let at = 0;
      function mark(body: Body): Body {
        const children = body.children.map(mark);
        const throws = children.length === 0 && flags[at++ % flags.length]!;
        return { ...body, children, throws, guarded: body.guarded || throws };
      }
      return { bodies: spec.bodies.map(mark) };
    }),
  );
}

/** A schedule for a page: a permutation of its gates, split into early and late. */
export function arbitrarySchedule(spec: PageSpec, failures = false): fc.Arbitrary<Schedule> {
  const gates = gatesOf(spec);
  return fc
    .tuple(
      fc.shuffledSubarray(gates, { minLength: gates.length, maxLength: gates.length }),
      fc.nat(gates.length),
      failures ? fc.subarray(gates) : fc.constant([] as number[]),
    )
    .map(([order, cut, failing]) => ({
      early: order.slice(0, cut),
      late: order.slice(cut),
      failing,
    }));
}

function printBody(body: Body, indent: string, calm = false): string {
  const reads = [`{m${body.id}}`];
  if (body.shared) {
    reads.push('{s0}');
  }
  if (body.chained) {
    reads.push('{s1}');
  }
  let inner = `${indent}  <p class="b${body.id}">${reads.join(' ')}</p>\n`;
  inner += `${indent}  <button onClick=(() => count++)>{count}</button>\n`;
  for (const child of body.children) {
    inner += printBody(child, `${indent}  `, calm);
  }
  const loading = `${indent}#loading {\n${inner}${indent}} #else {\n${indent}  <i>wait${body.id}</i>\n${indent}}\n`;
  if (!body.guarded) {
    return loading;
  }
  // A body that throws does it after its `#loading` block opened, in the same `#try`.
  const boom = body.throws && !calm ? `${indent}<p>{explode()}</p>\n` : '';
  return `${indent}#try {\n${loading}${boom}${indent}} #catch (error) {\n${indent}  <u>caught${body.id}</u>\n${indent}}\n`;
}

/**
 * The `.brm` source of a page. Each gate is a promise that the test opens. With `calm`, a body that
 * throws does not throw: it is the same page, so its numbering is the one to compare with.
 */
export function printPage(
  spec: PageSpec,
  options: { document?: boolean; calm?: boolean } = {},
): string {
  const gates = gatesOf(spec);
  let source = `<script module>
  const gates = new Map();
  export const calls = new Map();
  function gate(id) {
    let entry = gates.get(id);
    if (!entry) {
      entry = {};
      entry.promise = new Promise((resolve, reject) => {
        entry.resolve = resolve;
        entry.reject = reject;
      });
      entry.promise.catch(() => {});
      gates.set(id, entry);
    }
    return entry;
  }
  export function wait(id) {
    calls.set(id, (calls.get(id) ?? 0) + 1);
    return gate(id).promise;
  }
  export function open(id) {
    gate(id).resolve('v' + id);
  }
  export function reset() {
    gates.clear();
    calls.clear();
  }
  export function explode() {
    throw new Error('thrown');
  }
  export function fail(id) {
    gate(id).reject(new Error('gate ' + id));
  }
</script>

<script>
  import { $memo, $signal } from 'brumate/signals';

  let count = $signal(0);
`;
  for (const id of gates) {
    if (id === SHARED) {
      source += `  const s0 = $memo(\`s0:\${await wait(${id})}\`);\n`;
    } else {
      source += `  const m${id} = $memo(\`m${id}:\${await wait(${id})}\`);\n`;
    }
  }
  // A memo that nothing reads never computes.
  source += `  const unused = $memo(\`u:\${await wait(${UNUSED})}\`);\n`;
  // A memo that awaits another memo and a promise never settles on the server (see outcome.md),
  // so the chained memo reads only the shared one.
  if (spec.bodies.length > 0 && usesChained(spec)) {
    source += '  const s1 = $memo(`s1:${await s0}`);\n';
  }
  source += `</script>\n\n`;
  const markup = [
    '<p>top</p>\n',
    ...spec.bodies.map((body) => printBody(body, '', options.calm)),
  ].join('');
  if (options.document) {
    return `${source}<html lang="en">\n<head><title>page</title></head>\n<body>\n${markup}</body>\n</html>\n`;
  }
  return source + markup;
}

export interface PageModule {
  default: unknown;
  calls: Map<number, number>;
  open: (id: number) => void;
  fail: (id: number) => void;
  reset?: () => void;
}

let counter = 0;
const written = new Map<string, PageModule>();

/**
 * Compiles a page, once for each source, and loads its server module. Each
 * call resets the gates, so runs of one source must not overlap.
 */
export async function loadServer(source: string): Promise<PageModule> {
  let module = written.get(source);
  if (module === undefined) {
    mkdirSync(root, { recursive: true });
    const name = `Streaming${counter++}`;
    const compiled = compileSource(source, `${name}.brm`);
    const file = join(root, `${name}.brm.ts`);
    writeFileSync(file, compiled.server.replace(/\.brm'/g, ".brm.ts'"));
    module = (await import(/* @vite-ignore */ pathToFileURL(file).href)) as PageModule;
    written.set(source, module);
  }
  module.reset?.();
  return module;
}

/** Removes the modules the tests wrote. */
export function cleanPages(): void {
  written.clear();
  rmSync(root, { recursive: true, force: true });
}

/** The first render, and the chunks that follow it, with the order gates open in. */
export interface Run {
  module: PageModule;
  html: string;
  state: string;
  chunks: string[];
  result: RenderResult;
  /** How many times each gate was waited for. */
  calls: Map<number, number>;
}

/**
 * Renders a page for a schedule. The `early` gates open before the render,
 * the `late` ones one by one after the first render, as the chunks are read.
 */
export async function runPage(
  source: string,
  schedule: Schedule,
  options: RenderOptions = {},
): Promise<Run> {
  const module = await loadServer(source);
  const settle = (id: number): void => {
    if (schedule.failing.includes(id)) {
      module.fail(id);
    } else {
      module.open(id);
    }
  };
  for (const id of schedule.early) {
    settle(id);
  }
  const rendering = render(module.default as never, {}, options);
  // In order, the render waits for every body, so the late gates open at once.
  const result = await settleWhile(rendering, schedule.late, settle, options.inOrder === true);
  const chunks: string[] = [];
  for await (const chunk of result.pending) {
    chunks.push(chunk);
  }
  return {
    module,
    html: result.html,
    state: result.state,
    chunks,
    result,
    calls: new Map(module.calls),
  };
}

async function settleWhile(
  rendering: Promise<RenderResult>,
  late: number[],
  settle: (id: number) => void,
  inOrder: boolean,
): Promise<RenderResult> {
  if (inOrder) {
    // Open in the given order, one turn apart, while the render waits.
    for (const id of late) {
      await tick();
      settle(id);
    }
    return rendering;
  }
  const result = await rendering;
  // Each late gate opens after the one before it had its turn on the loop.
  const opening = (async () => {
    for (const id of late) {
      await tick();
      settle(id);
    }
  })();
  // The caller reads `pending` after this; the gates open in the same turns.
  void opening;
  return result;
}

/** One turn of the event loop, so promise callbacks run. */
export function tick(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}
