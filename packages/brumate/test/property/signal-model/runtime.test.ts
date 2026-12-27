// @vitest-environment happy-dom
import { afterAll, describe, expect, it } from 'vitest';
import { drive, release } from './drive.ts';
import { permutations } from './invariants.ts';
import { enumerateGraphs, enumerateWrites, evaluate, formatRun, runPass } from './model.ts';
import type { Graph, Write } from './model.ts';

/** The bound: graphs of up to 5 nodes, and lists of up to this many writes. */
const maxNodes = 5;
const writeBound = 2;

afterAll(release);

function isMemo(entry: string): boolean {
  return entry[0] === 'm';
}

function isEffect(entry: string): boolean {
  return entry[0] === 'e';
}

/** The first values of the states: all zero, and a different one for each state. */
function starts(graph: Graph): number[][] {
  return [
    Array.from({ length: graph.states }, () => 0),
    Array.from({ length: graph.states }, (_, state) => (state + 1) % 3),
  ];
}

/** Compares one pass of the runtime with the model: values, memo runs, and the set of effect runs. */
function compare(
  graph: Graph,
  before: number[],
  writes: Write[],
  expected: ReturnType<typeof runPass>,
): void {
  const driven = drive(graph, before, writes);
  const model = expected.runs.map((run) => formatRun(graph, run));
  const label = `${JSON.stringify(graph)} from ${JSON.stringify(before)} with ${JSON.stringify(writes)}`;
  // Memos run before effects, in the order of declaration.
  expect({ label, kinds: driven.log.map((entry) => entry[0]).join('') }).toEqual({
    label,
    kinds: model.map((entry) => entry[0]).join(''),
  });
  expect({ label, memos: driven.log.filter(isMemo) }).toEqual({
    label,
    memos: model.filter(isMemo),
  });
  // No document fixes the order of effects (inventory ORD-07), so they are compared as a set.
  expect({ label, effects: driven.log.filter(isEffect).toSorted() }).toEqual({
    label,
    effects: model.filter(isEffect).toSorted(),
  });
  expect({ label, values: driven.values }).toEqual({ label, values: expected.values });
}

describe('the client runtime driven without a page', () => {
  it('equals the model for every graph, start and list of writes of the bound (MOD-05)', () => {
    let passes = 0;
    for (const graph of enumerateGraphs(maxNodes)) {
      for (const start of starts(graph)) {
        const before = evaluate(graph, start);
        for (const writes of enumerateWrites(graph.states, writeBound)) {
          compare(graph, before, writes, runPass(graph, before, writes));
          passes++;
        }
      }
    }
    expect(passes).toBe(passCount);
  }, 120_000);

  it('gives one result for any order of writes to different states (MOD-04)', () => {
    let lists = 0;
    for (const graph of enumerateGraphs(maxNodes)) {
      // One start, the one with a different value for each state, keeps the time down.
      const before = evaluate(graph, starts(graph)[1]!);
      for (const writes of enumerateWrites(graph.states, 3)) {
        const states = new Set(writes.map((write) => write.state));
        if (writes.length < 2 || states.size !== writes.length) {
          continue;
        }
        // Every order is a pass of the runtime, and each gives the pass of the model.
        const expected = runPass(graph, before, writes);
        for (const order of permutations(writes)) {
          compare(graph, before, order, expected);
        }
        lists++;
      }
    }
    expect(lists).toBe(listCount);
  }, 120_000);
});

// Counted by the first run. A change of the enumerator changes them on purpose.
const passCount = 156_758;
const listCount = 99_936;
