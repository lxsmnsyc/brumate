import { evaluate, nodeCount, nodeName, runPass } from './model.ts';
import type { Graph, PassResult, Values, Write } from './model.ts';

/** Throws with the graph, the writes and the rule when a pass of the model breaks a rule. */
function fail(graph: Graph, before: Values, writes: Write[], rule: string): never {
  throw new Error(
    `${rule}\ngraph: ${JSON.stringify(graph)}\nbefore: ${JSON.stringify(before)}\nwrites: ${JSON.stringify(writes)}`,
  );
}

function sameResult(left: PassResult, right: PassResult): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/** The reads of each node that is not a state, with its node number. */
function readers(graph: Graph): { node: number; reads: number[]; effect: boolean }[] {
  const list = graph.memos.map((reads, index) => ({
    node: graph.states + index,
    reads,
    effect: false,
  }));
  for (const [index, reads] of graph.effects.entries()) {
    list.push({ node: graph.states + graph.memos.length + index, reads, effect: true });
  }
  return list;
}

/** True when every write puts back the value that the state holds at that moment. */
function writesChangeNothing(before: Values, writes: Write[]): boolean {
  const values = [...before];
  for (const write of writes) {
    if (!Object.is(values[write.state], write.value)) {
      return false;
    }
  }
  return true;
}

/** Applies the same writes as separate passes. */
function runSeparately(graph: Graph, before: Values, writes: Write[]): Values {
  let values = before;
  for (const write of writes) {
    values = runPass(graph, values, [write]).values;
  }
  return values;
}

export function* permutations<T>(items: T[]): Generator<T[]> {
  if (items.length <= 1) {
    yield items;
    return;
  }
  for (const [index, item] of items.entries()) {
    const rest = [...items.slice(0, index), ...items.slice(index + 1)];
    for (const tail of permutations(rest)) {
      yield [item, ...tail];
    }
  }
}

/**
 * Checks the rules of `model.md` for one pass. The oracle is the settled state
 * that a fresh evaluation of the graph gives, not the code of `runPass`. These checks are on the
 * model. The runtime meets the same pass in `runtime.test.ts` (no page) and `conformance.test.ts`.
 */
export function checkPass(graph: Graph, before: Values, writes: Write[]): void {
  const result = runPass(graph, before, writes);
  const states = result.values.slice(0, graph.states);
  const settled = evaluate(graph, states);

  // MOD-01, the end state: every memo holds the value of a fresh evaluation.
  if (result.values.some((value, node) => !Object.is(value, settled[node]))) {
    fail(graph, before, writes, 'MOD-01: the end state differs from a fresh evaluation');
  }

  // MOD-02: a node runs at most once.
  const seen = new Set<number>();
  for (const run of result.runs) {
    if (seen.has(run.node)) {
      fail(graph, before, writes, `MOD-02: ${nodeName(graph, run.node)} ran twice`);
    }
    seen.add(run.node);
  }

  // MOD-03: a pass is a bounded number of runs.
  if (result.runs.length > nodeCount(graph) - graph.states) {
    fail(graph, before, writes, 'MOD-03: more runs than nodes');
  }

  // MOD-01, glitch free. This is a sanity check of the model, not of the runtime: the runtime is
  // checked in `runtime.test.ts` and `conformance.test.ts`. A run reads the settled values, never an old one or a half way one.
  const info = readers(graph);
  for (const run of result.runs) {
    const reads = info.find((entry) => entry.node === run.node)!.reads;
    if (run.inputs.some((input, position) => !Object.is(input, settled[reads[position]!]))) {
      fail(
        graph,
        before,
        writes,
        `MOD-01: ${nodeName(graph, run.node)} read a value of the middle`,
      );
    }
  }

  // MOD-01, order. A sanity check of the model too: memos before effects, and every node after the nodes it reads that ran.
  let effectSeen = false;
  const position = new Map(result.runs.map((run, index) => [run.node, index]));
  for (const entry of info) {
    const index = position.get(entry.node);
    if (index === undefined) {
      continue;
    }
    if (entry.effect) {
      effectSeen = true;
    } else if (effectSeen) {
      fail(graph, before, writes, 'MOD-01: a memo ran after an effect');
    }
    for (const read of entry.reads) {
      const at = position.get(read);
      if (at !== undefined && at > index) {
        fail(graph, before, writes, 'MOD-01: a node ran before a node it reads');
      }
    }
  }

  // MOD-06, no missed run: a node whose reads end with other values than they began with runs.
  const old = evaluate(graph, before.slice(0, graph.states));
  for (const entry of info) {
    const differs = entry.reads.some((read) => !Object.is(old[read], settled[read]));
    if (differs && !seen.has(entry.node)) {
      fail(graph, before, writes, `MOD-06: ${nodeName(graph, entry.node)} missed a change`);
    }
  }

  // MOD-06, no run without a change: writes of the values that states hold run nothing.
  if (writesChangeNothing(before, writes) && result.runs.length > 0) {
    fail(graph, before, writes, 'MOD-06: an equal write ran a reader');
  }

  // MOD-04: any order of writes to different states gives the same pass.
  const distinct = new Set(writes.map((write) => write.state)).size === writes.length;
  if (distinct && writes.length > 1) {
    for (const order of permutations(writes)) {
      if (!sameResult(result, runPass(graph, before, order))) {
        fail(graph, before, writes, 'MOD-04: the order of independent writes changed the pass');
      }
    }
  }

  // ORD-25: the writes as one pass and as separate passes end in the same state.
  const apart = runSeparately(graph, before, writes);
  if (apart.some((value, node) => !Object.is(value, result.values[node]))) {
    fail(graph, before, writes, 'ORD-25: a batch and separate writes end in different states');
  }
}
