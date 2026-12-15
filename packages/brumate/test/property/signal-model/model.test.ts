import { describe, expect, it } from 'vitest';
import { checkPass } from './invariants.ts';
import { enumerateGraphs, enumerateWrites, evaluate, runPass } from './model.ts';
import type { Graph } from './model.ts';

/** The bound: graphs of up to this many nodes, and lists of up to this many writes. */
const maxNodes = 5;
const writeBound = 4;

/** The first values of the states: all zero, and a different one for each state. */
function starts(graph: Graph): number[][] {
  return [
    Array.from({ length: graph.states }, () => 0),
    Array.from({ length: graph.states }, (_, state) => (state + 1) % 3),
  ];
}

describe('model of the signal graph', () => {
  it('enumerates the graphs of the bound without repeats', () => {
    const seen = new Set<string>();
    for (const graph of enumerateGraphs(maxNodes)) {
      // Each node reads smaller nodes only, so no graph has a cycle (MOD-03).
      for (const [index, reads] of graph.memos.entries()) {
        expect(reads.every((read) => read < graph.states + index)).toBe(true);
      }
      for (const reads of graph.effects) {
        expect(reads.every((read) => read < graph.states + graph.memos.length)).toBe(true);
      }
      seen.add(JSON.stringify(graph));
    }
    expect(seen.size).toBe(graphCount);
  });

  it('keeps every rule on every graph, start and list of writes of the bound', () => {
    let passes = 0;
    for (const graph of enumerateGraphs(maxNodes)) {
      for (const start of starts(graph)) {
        const before = evaluate(graph, start);
        for (const writes of enumerateWrites(graph.states, writeBound)) {
          checkPass(graph, before, writes);
          passes++;
        }
      }
    }
    expect(passes).toBe(passCount);
  }, 60_000);

  it('runs the diamond once, after both memos (ORD-05)', () => {
    const graph: Graph = { states: 1, memos: [[0], [0]], effects: [[1, 2]] };
    const result = runPass(graph, evaluate(graph, [0]), [{ state: 0, value: 1 }]);
    expect(result.runs).toEqual([
      { node: 1, inputs: [1] },
      { node: 2, inputs: [1] },
      { node: 3, inputs: [1, 1] },
    ]);
  });

  it('stops a change at a memo that keeps its value (MOD-06)', () => {
    const graph: Graph = { states: 2, memos: [[0, 1]], effects: [[2]] };
    const before = evaluate(graph, [1, 2]);
    // s0 and s1 swap: the sum stays 0, so the memo runs but the effect does not.
    const result = runPass(graph, before, [
      { state: 0, value: 2 },
      { state: 1, value: 1 },
    ]);
    expect(result.runs).toEqual([{ node: 2, inputs: [2, 1] }]);
  });
});

// Counted by the first run. A change of the enumerator changes them on purpose.
const graphCount = 2035;
const passCount = 8_446_406;
