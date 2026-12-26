// @vitest-environment happy-dom
import { afterAll, describe, expect, it } from 'vitest';
import { drive, release } from '../signal-model/drive.ts';
import {
  enumerateGraphs,
  enumerateWrites,
  evaluate,
  formatRun,
  runPass,
} from '../signal-model/model.ts';
import type { Graph } from '../signal-model/model.ts';

/** The bound of the model tests: graphs of up to 5 nodes. */
const maxNodes = 5;

afterAll(release);

function isFlat(graph: Graph): boolean {
  return graph.memos.every((reads) => reads.every((node) => node < graph.states));
}

/**
 * Drives a handler that writes and then reads memo `read`, for every graph, start, list of
 * writes and read. Returns the first pass that differs from the model, or undefined.
 * The invariant: each memo runs once per pass, after every input has settled, whether or not
 * the handler reads a memo in the pass.
 */
function findMismatch(onlyFlat: boolean): string | undefined {
  for (const graph of enumerateGraphs(maxNodes)) {
    if (onlyFlat && !isFlat(graph)) {
      continue;
    }
    const starts = [
      Array.from({ length: graph.states }, () => 0),
      Array.from({ length: graph.states }, (_, state) => (state + 1) % 3),
    ];
    for (const start of starts) {
      const before = evaluate(graph, start);
      for (const writes of enumerateWrites(graph.states, 1)) {
        const expected = runPass(graph, before, writes);
        const memoRuns = expected.runs
          .map((run) => formatRun(graph, run))
          .filter((run) => run[0] === 'm')
          .toSorted();
        for (let index = 0; index < graph.memos.length; index++) {
          const driven = drive(graph, before, writes, graph.states + index);
          const label = `${JSON.stringify(graph)} from ${JSON.stringify(before)} with ${JSON.stringify(writes)} reading m${index}`;
          // The order of memos that do not read each other is not compared: the set of
          // `name:inputs` shows that each ran once with settled inputs.
          const runs = driven.log.filter((run) => run[0] === 'm').toSorted();
          if (JSON.stringify(runs) !== JSON.stringify(memoRuns)) {
            return `${label}: memo runs ${JSON.stringify(runs)}, expected ${JSON.stringify(memoRuns)}`;
          }
          if (JSON.stringify(driven.values) !== JSON.stringify(expected.values)) {
            return `${label}: values ${JSON.stringify(driven.values)}`;
          }
        }
      }
    }
  }
  return undefined;
}

describe('a handler that reads a memo after its writes, driven without a page', () => {
  // Control: with memos that read only state, the read changes nothing. It shows that the
  // driver and the comparison are sound, so a mismatch below is the runtime.
  it('runs each memo once with settled inputs when memos read only state', () => {
    expect(findMismatch(true)).toBeUndefined();
  }, 120_000);

  // A fixed enumeration, so it is stable. Its first graph with a diamond is `m0 = s0`, `m1 = s0`,
  // `m2 = m0 + m1`, a write of `s0`, then a read of `m0`, where `m2` must run once.
  it('runs each memo once with settled inputs when memos read memos', () => {
    expect(findMismatch(false)).toBeUndefined();
  }, 120_000);
});
