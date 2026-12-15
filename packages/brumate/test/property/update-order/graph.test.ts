// @vitest-environment happy-dom
// oxlint-disable vitest/no-conditional-expect, vitest/expect-expect -- The properties assert in helper functions, and a check applies only when its log entries exist.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import {
  applyWrites,
  arbitraryGraph,
  arbitrarySteps,
  clearLog,
  dirtyNames,
  dropLog,
  evaluate,
  loadPages,
  nameList,
  pageRuns,
  printGraph,
  readAll,
  readLog,
} from './support.ts';
import type { GraphSpec, Pages, Write } from './support.ts';

/** Effects that ran in earlier steps, with how many times. */
type RunCounts = number[];

function byName(left: { name: string }, right: { name: string }): number {
  return left.name.localeCompare(right.name);
}

/** Checks the log of one step of a graph without a writer effect. */
function checkStep(spec: GraphSpec, states: number[], writes: Write[], counts: RunCounts): void {
  const values = evaluate(spec, states);
  const dirty = dirtyNames(spec, new Set(writes.map((write) => write.state)));
  const log = readLog();

  // Each memo that depends on a write runs once with settled reads. Their order
  // is the order they were queued in, which the docs do not fix, so the check ignores it.
  const memos = log.filter((entry) => entry.kind === 'memo');
  const wantedMemos = spec.memos.flatMap((reads, index) =>
    dirty.has(`m${index}`) ? [{ name: `m${index}`, reads: readAll(values, reads) }] : [],
  );
  expect(memos.map(({ name, reads }) => ({ name, reads }))).toEqual(wantedMemos);

  // Each effect that depends on a write runs once with settled reads. Their order
  // is the order they were queued in, which the docs do not fix, so the check ignores it.
  const runs = log.filter((entry) => entry.kind === 'run');
  const wantedRuns = spec.effects.flatMap((reads, index) =>
    reads.some((name) => dirty.has(name))
      ? [{ name: `e${index}`, reads: readAll(values, reads) }]
      : [],
  );
  expect(runs.map(({ name, reads }) => ({ name, reads })).toSorted(byName)).toEqual(wantedRuns);

  // Every memo of the pass is done before the first effect runs.
  const firstRun = log.findIndex((entry) => entry.kind === 'run');
  const lastMemo = log.findLastIndex((entry) => entry.kind === 'memo');
  if (firstRun !== -1 && lastMemo !== -1) {
    expect(lastMemo).toBeLessThan(firstRun);
  }

  // An effect that ran before cleans up once, before it runs again.
  const cleans = log.filter((entry) => entry.kind === 'clean').map((entry) => entry.name);
  const wantedCleans = wantedRuns
    .map((entry) => entry.name)
    .filter((name) => counts[Number(name.slice(1))]! > 0);
  expect(cleans.toSorted()).toEqual(wantedCleans.toSorted());
  for (const name of cleans) {
    const cleaned = log.findIndex((entry) => entry.kind === 'clean' && entry.name === name);
    const ran = log.findIndex((entry) => entry.kind === 'run' && entry.name === name);
    expect(cleaned).toBeLessThan(ran);
  }
  for (const { name } of wantedRuns) {
    counts[Number(name.slice(1))]!++;
  }
}

/** Writes each group of a case, in one click each, and checks the log after each. */
async function playSteps(spec: GraphSpec, steps: Write[][], reads: number[] = []): Promise<void> {
  const page = await loadPages({ 'Page.brm': printGraph(spec) });
  try {
    await checkPage(page, spec, steps, reads);
  } finally {
    page.stop();
    dropLog();
  }
}

async function checkPage(
  page: Pages,
  spec: GraphSpec,
  steps: Write[][],
  reads: number[],
): Promise<void> {
  // The server runs each memo once, with the initial state.
  const initial = evaluate(spec, spec.states);
  expect(page.serverLog).toEqual(
    spec.memos.map((memoReads, index) => ({
      kind: 'memo',
      name: `m${index}`,
      reads: readAll(initial, memoReads),
    })),
  );
  for (const [name, value] of initial) {
    expect(document.querySelector(`.v-${name}`)!.textContent).toBe(String(value));
  }

  let states = spec.states;
  const counts: RunCounts = spec.effects.map(() => 0);
  for (const [index, writes] of steps.entries()) {
    clearLog();
    // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
    const next = await applyWrites(spec, states, writes, undefined, reads[index] ?? -1);
    checkStep(spec, next, writes, counts);
    states = next;
  }
}

/** `FC_WIDE=1` also draws memos that read memos for handler reads and writes in effects. */
const wide = process.env.FC_WIDE === '1';

/** A handler reads a memo after its writes. */
function handlerReadProperty(flat: boolean, runs: number, seed?: number): Promise<void> {
  return assertProperty(
    arbitraryGraph({ writer: false, flat }).chain((spec) =>
      fc.record({
        spec: fc.constant(spec),
        steps: arbitrarySteps(spec, 2),
        read: fc.integer({ min: 0, max: Math.max(0, spec.memos.length - 1) }),
      }),
    ),
    ({ spec, steps, read }) =>
      playSteps(
        spec,
        steps,
        steps.map(() => read),
      ),
    { runs, seed },
  );
}

describe('update order', () => {
  // A memo or an effect runs once per write, after everything it reads has settled, and
  // it reads what a from-scratch evaluation of the state gives.
  it('runs each node once with settled reads for separate writes', async () => {
    await assertProperty(
      arbitraryGraph({ writer: false }).chain((spec) =>
        fc.record({ spec: fc.constant(spec), steps: arbitrarySteps(spec, 1) }),
      ),
      ({ spec, steps }) => playSteps(spec, steps),
      { runs: pageRuns() },
    );
  }, 300_000);

  // A handler reads a memo after its writes: the memo computes first, and each memo still runs
  // once with settled reads. Memos read only state here: a memo of a memo breaks this, see the
  // pinned case below.
  it('runs each node once with settled reads when a handler reads a memo', async () => {
    await handlerReadProperty(true, pageRuns());
  }, 300_000);

  // The wide form: memos read memos. It fails today (see `fix-settle-reentrancy`), so it runs
  // only with `FC_WIDE=1`. The fix node removes `flat` above and this flag, and the pinned
  // seed case below becomes a plain test.
  it.skipIf(!wide)(
    'runs each node once when a handler reads a memo of memos',
    async () => {
      await handlerReadProperty(false, pageRuns());
    },
    300_000,
  );

  // Pinned seed that fails today with memos of memos. The fix node makes it a plain `it`.
  // Seed 1, 50 runs, fails. At the default seed the shrunk case is memos `m0 = s1`, `m1 = s1`,
  // `m2 = m1`, `m3 = m1`, effect `[m2]`, writes of `s1` and `s0`, a handler read of `m0`.
  it.fails('runs each node once for a pinned seed with memos of memos', async () => {
    await handlerReadProperty(false, 50, 1);
  }, 300_000);

  // Counterexample (found by hand from the property with memos of memos): the handler writes
  // `s0` and reads `m2` of `m0 = s0`, `m1 = m0`, `m2 = m0 + m1`. `settle` runs again inside the
  // compute of `m1` and computes `m2` with the old `m1`.
  it.fails('computes a diamond memo once when a handler reads it after a write', async () => {
    const spec: GraphSpec = {
      states: [0, 0],
      memos: [['s0'], ['m0'], ['m0', 'm1']],
      effects: [['m2']],
      writer: false,
    };
    await playSteps(spec, [[{ state: 0, delta: 1 }]], [2]);
  });

  // The same, when one handler writes several states: the pass runs once for the group.
  it('runs each node once with settled reads for writes of one handler', async () => {
    await assertProperty(
      arbitraryGraph({ writer: false }).chain((spec) =>
        fc.record({ spec: fc.constant(spec), steps: arbitrarySteps(spec, 3) }),
      ),
      ({ spec, steps }) => playSteps(spec, steps),
      { runs: pageRuns() },
    );
  }, 300_000);
});

/** The effects of a graph with a writer: each run is followed by a cleanup before the next run. */
function checkCleanups(names: string[]): void {
  for (const name of names) {
    let live = false;
    for (const entry of readLog()) {
      if (entry.name !== name || entry.kind === 'memo') {
        continue;
      }
      // A run needs the cleanup of the run before it, and a cleanup needs a run.
      expect(live).toBe(entry.kind === 'clean');
      live = entry.kind === 'run';
    }
  }
}

/** Plays steps of a graph whose last state is written by an effect. */
async function playWriter(spec: GraphSpec, steps: Write[][]): Promise<void> {
  const page = await loadPages({ 'Page.brm': printGraph(spec) });
  try {
    let states = spec.states;
    clearLog();
    for (const writes of steps) {
      const start = readLog().length;
      const before = states;
      // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
      const next = await applyWrites(spec, states, writes);
      // The user write comes first, then the write of the effect. Reads match one of the two.
      const middle = [...before];
      for (const write of writes) {
        middle[write.state] = before[write.state]! + write.delta;
      }
      const snapshots = [evaluate(spec, middle), evaluate(spec, next)];
      const final = snapshots[1]!;
      const log = readLog().slice(start);
      for (const entry of log) {
        if (entry.kind === 'clean') {
          continue;
        }
        const reads =
          entry.kind === 'memo'
            ? spec.memos[Number(entry.name.slice(1))]!
            : spec.effects[Number(entry.name.slice(1))]!;
        const wanted = snapshots.map((values) => readAll(values, reads));
        expect(wanted).toContainEqual(entry.reads);
      }
      // A node runs at most twice for a write: once for the user write, once for the effect.
      for (const name of [
        ...nameList('m', spec.memos.length),
        ...nameList('e', spec.effects.length),
      ]) {
        const runs = log.filter((entry) => entry.name === name && entry.kind !== 'clean');
        expect(runs.length).toBeLessThanOrEqual(2);
        // The last run of a node saw the settled state.
        if (runs.length > 0) {
          const reads = name.startsWith('m')
            ? spec.memos[Number(name.slice(1))]!
            : spec.effects[Number(name.slice(1))]!;
          expect(runs.at(-1)!.reads).toEqual(readAll(final, reads));
        }
      }
      states = next;
    }
    checkCleanups(spec.effects.map((_, index) => `e${index}`));
  } finally {
    page.stop();
    dropLog();
  }
}

function writerProperty(flat: boolean, runs: number, seed?: number): Promise<void> {
  return assertProperty(
    arbitraryGraph({ writer: true, flat }).chain((spec) =>
      fc.record({ spec: fc.constant(spec), steps: arbitrarySteps(spec, 2) }),
    ),
    ({ spec, steps }) => playWriter(spec, steps),
    { runs, seed },
  );
}

describe('update order with a write in an effect', () => {
  // An effect writes a state: no memo or effect reads a mix of the two states, a node runs
  // at most twice, its last run sees the settled state, and cleanups come before reruns. Memos
  // read state only here: a memo of a memo breaks this, see the pinned case below.
  it('settles to the from-scratch values with no mixed reads, with memos of state', async () => {
    await writerProperty(true, pageRuns());
  }, 300_000);

  // The wide form, with memos that read memos. It fails today, so it runs only with `FC_WIDE=1`.
  // The fix node `fix-settle-reentrancy` removes `flat` and this flag.
  it.skipIf(!wide)(
    'settles with no mixed reads, with memos of memos',
    async () => {
      await writerProperty(false, pageRuns());
    },
    300_000,
  );

  // Pinned seed that fails today with memos of memos. The fix node makes it a plain `it`.
  // Seed 1 fails at run 17. Shrunk: states `[2,1,20]`, memos `m0 = s0+s1+s2`, `m1 = s1+s2+m0`,
  // `m2 = s2`, `m3 = m0+m1`, effects `[m3]`, `[s0,s1,m2]`, `[s0,m0]`, a write of `s0`. A memo reads
  // the mix `[35,48]` of the new and the old value.
  it.fails('settles with no mixed reads for a pinned seed with memos of memos', async () => {
    await writerProperty(false, 50, 1);
  }, 300_000);

  // Counterexample (found by hand): `m0 = s1`, `m1 = m0`, `m2 = s0 + m1`, `m3 = m0 + m1`, an
  // effect `s1 = s0 * 10` and an effect that reads `m2`. A write of `s0` runs the write of the
  // effect, and the read of `m2` in the other effect settles the memos from inside the compute
  // of `m1`, which runs `m3` with the old `m1`.
  it.fails('does not run a memo with a half-updated diamond after a write of an effect', async () => {
    const spec: GraphSpec = {
      states: [0, 0],
      memos: [['s1'], ['m0'], ['s0', 'm1'], ['m0', 'm1']],
      effects: [['m2']],
      writer: true,
    };
    await playWriter(spec, [[{ state: 0, delta: 1 }]]);
  });
});
