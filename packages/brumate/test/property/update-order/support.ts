import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as fc from 'fast-check';
import { vi } from 'vitest';
import { compile } from '../../../src/index.ts';
import { render } from '../../../src/runtime/server.ts';
import { defaultRuns } from '../support/run.ts';
import { waitForLastCore, watchCore } from '../support/idle.ts';

const root = resolve(import.meta.dirname, '../../.output/property-update-order');

/** What a memo or an effect did, in the order it happened. */
export interface Entry {
  kind: 'memo' | 'run' | 'clean';
  name: string;
  /** The values the node read, in the order of its declaration. Empty for a cleanup. */
  reads: number[];
}

/** The helper module that generated pages import. It records into `globalThis.updateLog`. */
const ticksSource = `
type Entry = { kind: 'memo' | 'run' | 'clean'; name: string; reads: number[] };
function entries(): Entry[] {
  return ((globalThis as { updateLog?: Entry[] }).updateLog ??= []);
}
export function tick(name: string, offset: number, reads: number[]): number {
  entries().push({ kind: 'memo', name, reads: [...reads] });
  let total = offset;
  for (const read of reads) {
    total += read;
  }
  return total;
}
export function run(name: string, reads: number[]): void {
  entries().push({ kind: 'run', name, reads: [...reads] });
}
export function clean(name: string): void {
  entries().push({ kind: 'clean', name, reads: [] });
}
`;

/** Names with a prefix and a number, such as `m0` and `m1`. */
export function nameList(prefix: string, count: number): string[] {
  const names: string[] = [];
  for (let index = 0; index < count; index++) {
    names.push(`${prefix}${index}`);
  }
  return names;
}

export function readLog(): Entry[] {
  return (globalThis as { updateLog?: Entry[] }).updateLog ?? [];
}

export function clearLog(): void {
  (globalThis as { updateLog?: Entry[] }).updateLog = [];
}

export function dropLog(): void {
  delete (globalThis as { updateLog?: Entry[] }).updateLog;
  delete (globalThis as { pendingWrites?: unknown }).pendingWrites;
  delete (globalThis as { pendingRead?: unknown }).pendingRead;
  delete (globalThis as { handlerSeen?: unknown }).handlerSeen;
}

/** Runs per property for tests that load a page: an eighth of the harness default, since each case compiles and resumes pages. */
export function pageRuns(): number {
  const value = Number(process.env.FC_RUNS);
  const total = Number.isInteger(value) && value > 0 ? value : defaultRuns;
  return Math.max(5, Math.ceil(total / 8));
}

export interface Pages {
  /** The HTML that the server rendered. */
  html: string;
  /** The log of what server memos did while rendering. */
  serverLog: Entry[];
  /** Stops the loader and empties the document. */
  stop: () => void;
}

/** Runs a state record, as a browser does while it parses the page. */
function runState(script: Element): void {
  Object.defineProperty(document, 'currentScript', { configurable: true, value: script });
  try {
    // oxlint-disable-next-line no-eval -- The script is a state record from the server.
    (0, eval)(script.textContent!);
  } finally {
    delete (document as { currentScript?: unknown }).currentScript;
  }
}

function toRender(code: string): string {
  return code
    .replace(/\.brm\?brumate-render"/g, '.brm.render.ts"')
    .replace(/\.brm\?brumate-client&part=(\w+)"/g, '.brm.client.$1.ts"')
    .replace(/\.brm\?brumate-client"/g, '.brm.client.ts"');
}

/**
 * Compiles `.brm` files that import each other, renders `Page.brm` on the
 * server and resumes it in happy-dom. Needs `// @vitest-environment happy-dom`.
 */
export async function loadPages(files: Record<string, string>): Promise<Pages> {
  mkdirSync(root, { recursive: true });
  const dir = mkdtempSync(join(root, 'page-'));
  writeFileSync(join(dir, 'ticks.ts'), ticksSource);
  for (const [filename, source] of Object.entries(files)) {
    writeFileSync(join(dir, filename), source);
  }
  const modules = new Map<string, string>();
  try {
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
      modules.set(compiled.plan.id, pathToFileURL(join(dir, `${filename}.client.ts`)).href);
    }
  } catch (error) {
    // A page that does not compile leaves no folder behind.
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }

  await waitForLastCore();
  // Render on the server, then put the page in the document.
  clearLog();
  const server = await import(/* @vite-ignore */ pathToFileURL(join(dir, 'Page.brm.ts')).href);
  const { html, state } = await render(server.default, {});
  const serverLog = [...readLog()];
  clearLog();
  document.body.innerHTML = html + state;
  for (const script of document.body.querySelectorAll('script[b-state]')) {
    runState(script);
  }

  // Resume with the loader.
  vi.resetModules();
  const { start } = await import('../../../src/runtime/loader.ts');
  const stopLoader = start({
    load: async (id) => {
      const module = modules.get(id);
      if (module === undefined) {
        throw new Error(`Unknown module ${id}`);
      }
      return import(/* @vite-ignore */ module);
    },
  });
  await watchCore();
  return {
    html,
    serverLog,
    stop() {
      stopLoader();
      document.body.innerHTML = '';
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A graph of state, `$memo` values and effects. Memos and effects read names that come before them. */
export interface GraphSpec {
  /** Initial values of `s0`, `s1` and so on. */
  states: number[];
  /** Names that `m0`, `m1` and so on read. */
  memos: string[][];
  /** Names that `e0`, `e1` and so on read. Each effect has a cleanup. */
  effects: string[][];
  /** The last state is written by an effect that reads `s0`: it always holds `s0 * 10`. */
  writer: boolean;
}

export interface Write {
  state: number;
  delta: number;
}

export function arbitraryGraph(options: {
  writer: boolean;
  /** False draws a graph without memos. */
  memos?: boolean;
  /** True draws memos that read only state, so no memo reads another. */
  flat?: boolean;
}): fc.Arbitrary<GraphSpec> {
  return fc
    .record({
      stateCount: fc.integer({ min: 2, max: 4 }),
      values: fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 4, maxLength: 4 }),
      memoCount: fc.integer({ min: 0, max: options.memos === false ? 0 : 5 }),
      effectCount: fc.integer({ min: 1, max: 3 }),
    })
    .chain((base) => {
      const states = base.values.slice(0, base.stateCount);
      if (options.writer) {
        states[states.length - 1] = states[0]! * 10;
      }
      const stateNames = states.map((_, index) => `s${index}`);
      const memos: fc.Arbitrary<string[]>[] = [];
      const before = [...stateNames];
      for (let index = 0; index < base.memoCount; index++) {
        const readable = options.flat ? stateNames : [...before];
        memos.push(
          fc.subarray(readable, { minLength: 1, maxLength: Math.min(3, readable.length) }),
        );
        before.push(`m${index}`);
      }
      const effects = fc.array(
        fc.subarray(before, { minLength: 1, maxLength: Math.min(3, before.length) }),
        {
          minLength: base.effectCount,
          maxLength: base.effectCount,
        },
      );
      return fc.record({
        states: fc.constant(states),
        memos: memos.length > 0 ? fc.tuple(...memos) : fc.constant<string[][]>([]),
        effects,
        writer: fc.constant(options.writer),
      });
    });
}

/** The state that tests may write: all of them, but the one that the writer effect owns. */
export function writable(spec: GraphSpec): number[] {
  const count = spec.writer ? spec.states.length - 1 : spec.states.length;
  return [...Array(count).keys()];
}

/** Groups of writes: each group is one handler call. Each group writes a state at most once. */
export function arbitrarySteps(spec: GraphSpec, maxWrites: number): fc.Arbitrary<Write[][]> {
  const write = fc.record({
    state: fc.constantFrom(...writable(spec)),
    delta: fc.integer({ min: 1, max: 5 }),
  });
  const group = fc.uniqueArray(write, {
    selector: (item) => item.state,
    minLength: 1,
    maxLength: maxWrites,
  });
  return fc.array(group, { minLength: 1, maxLength: 3 });
}

/** A child component: its props are parent names, and its memos and effects read the props. */
export interface ChildSpec {
  /** The parent name that each prop `x0`, `x1` and so on gets. */
  props: string[];
  /** Names that `c0`, `c1` and so on read. */
  memos: string[][];
  /** Names that `f0`, `f1` and so on read. Each effect has a cleanup. */
  effects: string[][];
}

export function arbitraryChild(spec: GraphSpec): fc.Arbitrary<ChildSpec> {
  const parentNames = [...nameList('s', spec.states.length), ...nameList('m', spec.memos.length)];
  return fc
    .record({
      props: fc.array(fc.constantFrom(...parentNames), { minLength: 1, maxLength: 3 }),
      memoCount: fc.integer({ min: 0, max: 3 }),
      effectCount: fc.integer({ min: 1, max: 2 }),
    })
    .chain((base) => {
      const memos: fc.Arbitrary<string[]>[] = [];
      const before = base.props.map((_, index) => `x${index}`);
      for (let index = 0; index < base.memoCount; index++) {
        memos.push(
          fc.subarray([...before], { minLength: 1, maxLength: Math.min(3, before.length) }),
        );
        before.push(`c${index}`);
      }
      return fc.record({
        props: fc.constant(base.props),
        memos: memos.length > 0 ? fc.tuple(...memos) : fc.constant<string[][]>([]),
        effects: fc.array(
          fc.subarray(before, { minLength: 1, maxLength: Math.min(3, before.length) }),
          {
            minLength: base.effectCount,
            maxLength: base.effectCount,
          },
        ),
      });
    });
}

/** Prints `Child.brm`. */
export function printChild(child: ChildSpec): string {
  const names = child.props.map((_, index) => `x${index}`);
  const script = [
    `import { $effect, $memo, $props } from 'brumate/signals';`,
    `import { clean, run, tick } from './ticks.ts';`,
    '',
    `const { ${names.join(', ')} } = $props<{ ${names.map((name) => `${name}: number`).join('; ')} }>();`,
  ];
  for (const [index, reads] of child.memos.entries()) {
    script.push(`const c${index} = $memo(tick('c${index}', ${index + 1}, [${reads.join(', ')}]));`);
  }
  for (const [index, reads] of child.effects.entries()) {
    script.push(
      `$effect(() => {`,
      `  run('f${index}', [${reads.join(', ')}]);`,
      `  return () => clean('f${index}');`,
      `});`,
    );
  }
  const shown = [...names, ...nameList('c', child.memos.length)];
  const markup = shown.map((name) => `<p class="v-${name}">{${name}}</p>`);
  return `<script>\n${script.map((line) => (line ? `  ${line}` : line)).join('\n')}\n</script>\n\n${markup.join('\n')}\n`;
}

/** Computes the props and the memos of a child from the values of its parent. */
export function evaluateChild(child: ChildSpec, parent: Map<string, number>): Map<string, number> {
  const values = new Map<string, number>();
  for (const [index, name] of child.props.entries()) {
    values.set(`x${index}`, parent.get(name)!);
  }
  for (const [index, reads] of child.memos.entries()) {
    let total = index + 1;
    for (const name of reads) {
      total += values.get(name)!;
    }
    values.set(`c${index}`, total);
  }
  return values;
}

/** The names of a child that depend on the dirty names of its parent. */
export function dirtyChild(child: ChildSpec, parent: Set<string>): Set<string> {
  const dirty = new Set<string>();
  for (const [index, name] of child.props.entries()) {
    if (parent.has(name)) {
      dirty.add(`x${index}`);
    }
  }
  for (const [index, reads] of child.memos.entries()) {
    if (reads.some((name) => dirty.has(name))) {
      dirty.add(`c${index}`);
    }
  }
  return dirty;
}

/** Prints the `Page.brm` source of a graph, with a child that the page renders when given. */
export function printGraph(spec: GraphSpec, child?: ChildSpec): string {
  const imports = ['$effect', '$memo', '$signal'];
  const script = [
    ...(child ? [`import Child from './Child.brm';`] : []),
    `import { ${imports.join(', ')} } from 'brumate/signals';`,
    `import { clean, run, tick } from './ticks.ts';`,
    '',
  ];
  for (const [index, value] of spec.states.entries()) {
    script.push(`let s${index} = $signal(${value});`);
  }
  for (const [index, reads] of spec.memos.entries()) {
    script.push(`const m${index} = $memo(tick('m${index}', ${index + 1}, [${reads.join(', ')}]));`);
  }
  for (const [index, reads] of spec.effects.entries()) {
    script.push(
      `$effect(() => {`,
      `  run('e${index}', [${reads.join(', ')}]);`,
      `  return () => clean('e${index}');`,
      `});`,
    );
  }
  if (spec.writer) {
    const last = spec.states.length - 1;
    script.push(`$effect(() => {`, `  s${last} = s0 * 10;`, `});`);
  }
  script.push('', 'function go() {');
  script.push('  const writes = (globalThis as any).pendingWrites as [number, number][];');
  script.push('  for (const [index, value] of writes) {');
  // The handler can write every state, so no state is written only by an effect.
  const writeCount = spec.states.length;
  for (let index = 0; index < writeCount; index++) {
    script.push(`    ${index === 0 ? '' : 'else '}if (index === ${index}) s${index} = value;`);
  }
  script.push('  }');
  // A read of a memo in the handler, after the writes: the memo computes first if it waits.
  if (spec.memos.length > 0) {
    script.push('  const read = (globalThis as any).pendingRead as number;');
    script.push('  let seen: number | undefined;');
  }
  for (const index of spec.memos.keys()) {
    script.push(`  ${index === 0 ? '' : 'else '}if (read === ${index}) seen = m${index};`);
  }
  if (spec.memos.length > 0) {
    script.push('  (globalThis as any).handlerSeen = seen;');
  }
  script.push('}');
  const names = [...spec.states.keys()].map((index) => `s${index}`);
  names.push(...nameList('m', spec.memos.length));
  const markup = [`<button class="go" onClick=go>Go</button>`];
  for (const name of names) {
    markup.push(`<p class="v-${name}">{${name}}</p>`);
  }
  if (child) {
    const attributes = child.props.map((name, index) => `x${index}=${name}`);
    markup.push(`<Child ${attributes.join(' ')} />`);
  }
  return `<script>\n${script.map((line) => (line ? `  ${line}` : line)).join('\n')}\n</script>\n\n${markup.join('\n')}\n`;
}

/** Computes every state and memo from the states, in order of declaration. */
export function evaluate(spec: GraphSpec, states: number[]): Map<string, number> {
  const values = new Map<string, number>();
  for (const [index, value] of states.entries()) {
    values.set(`s${index}`, value);
  }
  for (const [index, reads] of spec.memos.entries()) {
    let total = index + 1;
    for (const name of reads) {
      total += values.get(name)!;
    }
    values.set(`m${index}`, total);
  }
  return values;
}

export function readAll(values: Map<string, number>, names: string[]): number[] {
  return names.map((name) => values.get(name)!);
}

/** The names that depend on a changed state, directly or through memos. */
export function dirtyNames(spec: GraphSpec, changed: Set<number>): Set<string> {
  const dirty = new Set<string>();
  for (const index of changed) {
    dirty.add(`s${index}`);
  }
  for (const [index, reads] of spec.memos.entries()) {
    if (reads.some((name) => dirty.has(name))) {
      dirty.add(`m${index}`);
    }
  }
  return dirty;
}

/** Clicks the button once with a group of writes and waits until the page shows them. */
export async function applyWrites(
  spec: GraphSpec,
  states: number[],
  writes: Write[],
  child?: ChildSpec,
  /** The index of a memo that the handler reads after its writes. */
  read = -1,
): Promise<number[]> {
  const next = [...states];
  const pending: [number, number][] = [];
  for (const write of writes) {
    next[write.state] = states[write.state]! + write.delta;
    pending.push([write.state, next[write.state]!]);
  }
  if (spec.writer) {
    next[next.length - 1] = next[0]! * 10;
  }
  (globalThis as { pendingWrites?: unknown }).pendingWrites = pending;
  (globalThis as { pendingRead?: unknown }).pendingRead = read;
  (globalThis as { handlerSeen?: unknown }).handlerSeen = undefined;
  document.querySelector('.go')!.dispatchEvent(new Event('click', { bubbles: true }));
  const expected = evaluate(spec, next);
  if (child) {
    for (const [name, value] of evaluateChild(child, expected)) {
      expected.set(name, value);
    }
  }
  await vi.waitFor(
    () => {
      for (const [name, value] of expected) {
        const shown = document.querySelector(`.v-${name}`)!.textContent;
        if (shown !== String(value)) {
          throw new Error(`.v-${name} shows ${shown}, expected ${value}`);
        }
      }
    },
    { timeout: 5000 },
  );
  // Let a pass that the DOM does not show finish before the log is read.
  await new Promise((done) => setTimeout(done, 15));
  if (read >= 0 && spec.memos.length > 0) {
    const seen = (globalThis as { handlerSeen?: number }).handlerSeen;
    if (seen !== expected.get(`m${read}`)) {
      throw new Error(`The handler read m${read} as ${seen}, expected ${expected.get(`m${read}`)}`);
    }
  }
  return next;
}
