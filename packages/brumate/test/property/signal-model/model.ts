/**
 * A small model of the signal graph of one component and of the update pass.
 * `model.md` states the rules. The model knows state, memos and effects with
 * static dependencies, and nothing else.
 */

/** Nodes are numbered: states first, then memos, then effects. Each node reads earlier nodes. */
export interface Graph {
  states: number;
  /** The nodes that each memo reads. Memo `i` is node `states + i` and reads smaller nodes. */
  memos: number[][];
  /** The nodes that each effect reads. These are states and memos. */
  effects: number[][];
}

/** A write of a number to a state. */
export interface Write {
  state: number;
  value: number;
}

/** One run of a memo or an effect: the node and the values it read. */
export interface Run {
  node: number;
  inputs: number[];
}

/** The values a memo can take. A small range makes equal values common, so a memo cuts a change off. */
export const range = 3;

/** The values of states and memos, by node. */
export type Values = number[];

/** The function of every memo, and the value an effect reads. */
export function compute(inputs: number[]): number {
  let total = 0;
  for (const input of inputs) {
    total += input;
  }
  return total % range;
}

export function nodeCount(graph: Graph): number {
  return graph.states + graph.memos.length + graph.effects.length;
}

export function nodeName(graph: Graph, node: number): string {
  if (node < graph.states) {
    return `s${node}`;
  }
  if (node < graph.states + graph.memos.length) {
    return `m${node - graph.states}`;
  }
  return `e${node - graph.states - graph.memos.length}`;
}

/** The values of every state and memo, computed from the states alone. */
export function evaluate(graph: Graph, states: number[]): Values {
  const values = [...states];
  for (const reads of graph.memos) {
    values.push(compute(reads.map((node) => values[node]!)));
  }
  return values;
}

export interface PassResult {
  values: Values;
  runs: Run[];
}

/**
 * One pass. The writes land first. A write of a value that equals the current
 * one changes nothing. Then each memo that reads a changed node runs once, in
 * the order of declaration, and effects run after all memos, in the order of
 * declaration. A node is changed when it was written with a new value or a
 * memo computed a new value.
 */
export function runPass(graph: Graph, before: Values, writes: Write[]): PassResult {
  const values = [...before];
  const changed = new Set<number>();
  for (const write of writes) {
    if (!Object.is(values[write.state], write.value)) {
      values[write.state] = write.value;
      changed.add(write.state);
    }
  }
  const runs: Run[] = [];
  for (const [index, reads] of graph.memos.entries()) {
    if (reads.some((node) => changed.has(node))) {
      const inputs = reads.map((node) => values[node]!);
      runs.push({ node: graph.states + index, inputs });
      const value = compute(inputs);
      if (!Object.is(values[graph.states + index], value)) {
        values[graph.states + index] = value;
        changed.add(graph.states + index);
      }
    }
  }
  for (const [index, reads] of graph.effects.entries()) {
    if (reads.some((node) => changed.has(node))) {
      const node = graph.states + graph.memos.length + index;
      runs.push({ node, inputs: reads.map((read) => values[read]!) });
    }
  }
  return { values, runs };
}

/** Every non-empty subset of `0..count - 1`, as sorted lists. */
function subsets(count: number): number[][] {
  const result: number[][] = [];
  for (let mask = 1; mask < 2 ** count; mask++) {
    const subset: number[] = [];
    for (let node = 0; node < count; node++) {
      if (mask & (1 << node)) {
        subset.push(node);
      }
    }
    result.push(subset);
  }
  return result;
}

/**
 * Every graph with `1` to `max` nodes and at least one state. Symmetry
 * reduction: nodes come in the order states, memos, effects; the reads of a node
 * are a set of earlier nodes, listed in order. An effect reads at least one
 * state or memo, and a memo at least one earlier node.
 */
export function* enumerateGraphs(max: number): Generator<Graph> {
  for (let states = 1; states <= max; states++) {
    for (let memos = 0; states + memos <= max; memos++) {
      for (let effects = 0; states + memos + effects <= max; effects++) {
        yield* fill({ states, memos: [], effects: [] }, memos, effects);
      }
    }
  }
}

function* fill(graph: Graph, memos: number, effects: number): Generator<Graph> {
  if (graph.memos.length < memos) {
    for (const reads of subsets(graph.states + graph.memos.length)) {
      yield* fill({ ...graph, memos: [...graph.memos, reads] }, memos, effects);
    }
    return;
  }
  if (graph.effects.length < effects) {
    for (const reads of subsets(graph.states + graph.memos.length)) {
      yield* fill({ ...graph, effects: [...graph.effects, reads] }, memos, effects);
    }
    return;
  }
  yield graph;
}

/** Every list of up to `length` writes to the states of a graph. */
export function* enumerateWrites(states: number, length: number): Generator<Write[]> {
  yield [];
  if (length === 0) {
    return;
  }
  for (let state = 0; state < states; state++) {
    for (let value = 0; value < range; value++) {
      for (const rest of enumerateWrites(states, length - 1)) {
        yield [{ state, value }, ...rest];
      }
    }
  }
}

/** The source of a `.brm` page for a graph. The functions log each run to `globalThis.modelLog`. */
export function printGraph(graph: Graph, initial: number[]): string {
  const names = (reads: number[]): string[] => reads.map((node) => nodeName(graph, node));
  const lines: string[] = [
    `import { $effect, $memo, $signal } from 'brumate/signals';`,
    '',
    'function track(name: string, ...inputs: number[]): number {',
    '  (globalThis as any).modelLog.push(`${name}:${inputs.join(",")}`);',
    `  return inputs.reduce((total, input) => total + input, 0) % ${range};`,
    '}',
    '',
  ];
  for (let state = 0; state < graph.states; state++) {
    lines.push(`let s${state} = $signal(${initial[state]});`);
  }
  for (const [index, reads] of graph.memos.entries()) {
    lines.push(`const m${index} = $memo(track('m${index}', ${names(reads).join(', ')}));`);
  }
  lines.push('');
  for (const [index, reads] of graph.effects.entries()) {
    lines.push(`$effect(() => {`, `  track('e${index}', ${names(reads).join(', ')});`, '});');
  }
  // One handler writes what the test sets in `globalThis.modelWrites`, so its writes are one pass.
  lines.push('', 'function onClick() {');
  lines.push('  for (const [state, value] of (globalThis as any).modelWrites) {');
  for (let state = 0; state < graph.states; state++) {
    lines.push(`    if (state === ${state}) s${state} = value;`);
  }
  lines.push('  }', '  (globalThis as any).modelPasses++;', '}');
  const all = Array.from({ length: graph.states + graph.memos.length }, (_, node) =>
    nodeName(graph, node),
  );
  const markup = [
    '<button class="go" {onClick}>go</button>',
    `<p class="all">${all.map((name) => `{${name}}`).join(' ')}</p>`,
  ];
  return `<script>\n${lines.map((line) => (line ? `  ${line}` : line)).join('\n')}\n</script>\n\n${markup.join('\n')}\n`;
}

/** A run as the page logs it. */
export function formatRun(graph: Graph, run: Run): string {
  return `${nodeName(graph, run.node)}:${run.inputs.join(',')}`;
}
