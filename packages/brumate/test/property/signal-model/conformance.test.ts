// @vitest-environment happy-dom
import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { loadPage } from '../support/page.ts';
import { enumerateGraphs, evaluate, formatRun, printGraph, range, runPass } from './model.ts';
import type { Graph, Write } from './model.ts';

interface Globals {
  modelLog?: string[];
  modelWrites?: [number, number][];
  modelPasses?: number;
}
const globals = globalThis as Globals;
let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  stop = undefined;
  delete globals.modelLog;
  delete globals.modelWrites;
  delete globals.modelPasses;
  vi.unstubAllGlobals();
});

/** Clicks the button once with these writes, and waits for the handler and the effects after it. */
async function click(writes: Write[]): Promise<string[]> {
  const before = globals.modelPasses!;
  globals.modelLog = [];
  globals.modelWrites = writes.map((write) => [write.state, write.value]);
  document.querySelector('.go')!.dispatchEvent(new Event('click', { bubbles: true }));
  await vi.waitFor(() => expect(globals.modelPasses).toBe(before + 1), { timeout: 5000 });
  // The effects run in the task of the handler. One more task lets anything later show.
  await new Promise((resolve) => setTimeout(resolve, 0));
  return globals.modelLog;
}

function isMemo(entry: string): boolean {
  return entry[0] === 'm';
}

function isEffect(entry: string): boolean {
  return entry[0] === 'e';
}

/** The values that the page shows, in the order of the nodes. */
function shown(): string {
  return document.querySelector('.all')!.textContent!;
}

/**
 * Loads the page of a graph and runs the passes. Each pass is one click, so its writes are one
 * pass. The run log and the markup must equal the model after each pass.
 */
async function conform(graph: Graph, initial: number[], passes: Write[][]): Promise<string> {
  globals.modelLog = [];
  globals.modelPasses = 0;
  const page = await loadPage(printGraph(graph, initial));
  stop = page.stop;
  let values = evaluate(graph, initial);
  expect(shown()).toBe(values.join(' '));
  for (const writes of passes) {
    const model = runPass(graph, values, writes);
    // Passes run one after the other, since each starts from the state that the last one left.
    // oxlint-disable-next-line no-await-in-loop
    const log = await click(writes);
    const label = `${JSON.stringify(graph)} from ${JSON.stringify(values)} with ${JSON.stringify(writes)}`;
    const expected = model.runs.map((run) => formatRun(graph, run));
    // Memos run before effects, and each memo runs in the order of its declaration.
    expect({ label, kinds: log.map((entry) => entry[0]).join('') }).toEqual({
      label,
      kinds: expected.map((entry) => entry[0]).join(''),
    });
    expect({ label, memos: log.filter(isMemo) }).toEqual({ label, memos: expected.filter(isMemo) });
    // The order of effects follows the order in which writes queued them. No rule fixes it.
    expect({ label, effects: log.filter(isEffect).toSorted() }).toEqual({
      label,
      effects: expected.filter(isEffect).toSorted(),
    });
    expect({ label, shown: shown() }).toEqual({ label, shown: model.values.join(' ') });
    values = model.values;
  }
  // The markup that the page shows at the end, which the caller may compare with another page.
  const end = shown();
  page.stop();
  stop = undefined;
  return end;
}

/** The runs of a page property: `FC_RUNS`, at most 40, since each case compiles a page. */
function cappedRuns(): number {
  const wanted = Number(process.env.FC_RUNS ?? 100);
  return Math.min(Number.isInteger(wanted) ? wanted : 100, 40);
}

/** A graph of up to 5 nodes, its first values and passes of up to 4 writes. */
function arbitraryCase(): fc.Arbitrary<{ graph: Graph; initial: number[]; passes: Write[][] }> {
  const graphs = [...enumerateGraphs(5)];
  return fc.constantFrom(...graphs).chain((graph) =>
    fc.record({
      graph: fc.constant(graph),
      initial: fc.array(fc.integer({ min: 0, max: range - 1 }), {
        minLength: graph.states,
        maxLength: graph.states,
      }),
      passes: fc.array(
        fc.array(
          fc.record({
            state: fc.integer({ min: 0, max: graph.states - 1 }),
            value: fc.integer({ min: 0, max: range - 1 }),
          }),
          { maxLength: 4 },
        ),
        { minLength: 1, maxLength: 3 },
      ),
    }),
  );
}

/** Writes that touch every state, with equal values, batches and a write that is undone. */
function scriptOf(graph: Graph): Write[][] {
  const first = { state: 0, value: 1 };
  const script: Write[][] = [[first], [first], [{ state: 0, value: 0 }]];
  if (graph.states > 1) {
    script.push([
      { state: 0, value: 2 },
      { state: 1, value: 1 },
    ]);
    script.push([{ state: 1, value: 2 }]);
  }
  // A write that is undone in the same pass.
  script.push([
    { state: graph.states - 1, value: 2 },
    { state: graph.states - 1, value: 0 },
  ]);
  return script;
}

const shapes: Record<string, Graph> = {
  'a state read by an effect': { states: 1, memos: [], effects: [[0]] },
  'a chain': { states: 1, memos: [[0], [1]], effects: [[2]] },
  'the diamond (ORD-05)': { states: 1, memos: [[0], [0]], effects: [[1, 2]] },
  'a memo of two states, read by an effect': { states: 2, memos: [[0, 1]], effects: [[2]] },
  'a memo that reads a state and a memo, as in #152': {
    states: 2,
    memos: [[0], [0, 1, 2]],
    effects: [[0, 3]],
  },
  'effects that read the same nodes': {
    states: 2,
    memos: [[1]],
    effects: [[0, 2], [2], [0, 1, 2]],
  },
  'a wide graph': { states: 2, memos: [[0], [1], [2, 3]], effects: [[4]] },
};

describe('the client runtime against the model', () => {
  for (const [name, graph] of Object.entries(shapes)) {
    it(`${name}: runs, order and markup match`, async () => {
      const initial = Array.from({ length: graph.states }, (_, state) => state % range);
      const passes = scriptOf(graph);
      const end = await conform(graph, initial, passes);
      let values = evaluate(graph, initial);
      for (const writes of passes) {
        values = runPass(graph, values, writes).values;
      }
      expect(end).toBe(values.join(' '));
    });
  }

  it('matches the model on generated graphs, starts and passes (MOD-05)', async () => {
    // Each case compiles a page, so the runs are capped whatever FC_RUNS says.
    await expect(
      assertProperty(
        arbitraryCase(),
        async (value) => {
          await conform(value.graph, value.initial, value.passes);
        },
        {
          runs: cappedRuns(),
        },
      ),
    ).resolves.toBeUndefined();
  }, 300_000);

  it('ends in the same markup with the writes as one pass or as separate passes (ORD-25)', async () => {
    const property = assertProperty(
      arbitraryCase(),
      async (value) => {
        const writes = value.passes.flat();
        const ends: string[] = [];
        for (const passes of [[writes], writes.map((write) => [write])]) {
          // oxlint-disable-next-line no-await-in-loop -- Each page needs the document alone.
          ends.push(await conform(value.graph, value.initial, passes));
        }
        expect(ends[0]).toBe(ends[1]);
      },
      { runs: cappedRuns() },
    );
    await expect(property).resolves.toBeUndefined();
  }, 300_000);
});
