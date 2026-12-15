// @vitest-environment happy-dom
// oxlint-disable vitest/no-conditional-expect, vitest/expect-expect -- The properties assert in helper functions, and a check applies only when its log entries exist.
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import {
  applyWrites,
  arbitraryChild,
  arbitraryGraph,
  arbitrarySteps,
  clearLog,
  dirtyChild,
  dirtyNames,
  dropLog,
  evaluate,
  evaluateChild,
  loadPages,
  pageRuns,
  printChild,
  printGraph,
  readAll,
  readLog,
} from './support.ts';
import type { ChildSpec, GraphSpec, Write } from './support.ts';

/** Plays steps of a parent that passes names to a child, and checks each step. */
async function playChild(spec: GraphSpec, child: ChildSpec, steps: Write[][]): Promise<void> {
  const page = await loadPages({
    'Page.brm': printGraph(spec, child),
    'Child.brm': printChild(child),
  });
  try {
    const initial = evaluate(spec, spec.states);
    const initialChild = evaluateChild(child, initial);
    // The server renders the child with the props of the parent, and computes each memo once.
    for (const [name, value] of initialChild) {
      expect(document.querySelector(`.v-${name}`)!.textContent).toBe(String(value));
    }
    const serverChild = page.serverLog.filter((entry) => entry.name.startsWith('c'));
    expect(serverChild).toEqual(
      child.memos.map((reads, index) => ({
        kind: 'memo',
        name: `c${index}`,
        reads: readAll(initialChild, reads),
      })),
    );

    let states = spec.states;
    const ran = new Set<string>();
    for (const writes of steps) {
      clearLog();
      // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
      const next = await applyWrites(spec, states, writes, child);
      const values = evaluate(spec, next);
      const childValues = evaluateChild(child, values);
      const dirty = dirtyNames(spec, new Set(writes.map((write) => write.state)));
      const dirtyKid = dirtyChild(child, dirty);
      const log = readLog();

      // Each memo of the child that depends on a write runs once, with every prop already new.
      const kidMemos = log.filter((entry) => entry.kind === 'memo' && entry.name.startsWith('c'));
      expect(kidMemos.map(({ name, reads }) => ({ name, reads }))).toEqual(
        child.memos.flatMap((reads, index) =>
          dirtyKid.has(`c${index}`)
            ? [{ name: `c${index}`, reads: readAll(childValues, reads) }]
            : [],
        ),
      );
      const parentMemos = log.filter(
        (entry) => entry.kind === 'memo' && entry.name.startsWith('m'),
      );
      expect(parentMemos.map(({ name }) => name)).toEqual(
        spec.memos.flatMap((_, index) => (dirty.has(`m${index}`) ? [`m${index}`] : [])),
      );

      // The memos of the parent are done before those of the child.
      const lastParent = log.findLastIndex(
        (entry) => entry.kind === 'memo' && entry.name.startsWith('m'),
      );
      const firstKid = log.findIndex(
        (entry) => entry.kind === 'memo' && entry.name.startsWith('c'),
      );
      if (lastParent !== -1 && firstKid !== -1) {
        expect(lastParent).toBeLessThan(firstKid);
      }

      // Each effect that depends on a write runs once with settled reads. Effects of the
      // child run before those of the parent, and after every memo.
      const kidRuns = log.filter((entry) => entry.kind === 'run' && entry.name.startsWith('f'));
      expect(kidRuns.map(({ name, reads }) => ({ name, reads })).toSorted(byName)).toEqual(
        child.effects.flatMap((reads, index) =>
          reads.some((name) => dirtyKid.has(name))
            ? [{ name: `f${index}`, reads: readAll(childValues, reads) }]
            : [],
        ),
      );
      const parentRuns = log.filter((entry) => entry.kind === 'run' && entry.name.startsWith('e'));
      expect(parentRuns.map(({ name, reads }) => ({ name, reads })).toSorted(byName)).toEqual(
        spec.effects.flatMap((reads, index) =>
          reads.some((name) => dirty.has(name))
            ? [{ name: `e${index}`, reads: readAll(values, reads) }]
            : [],
        ),
      );
      const lastKidRun = log.findLastIndex(
        (entry) => entry.kind === 'run' && entry.name.startsWith('f'),
      );
      const firstParentRun = log.findIndex(
        (entry) => entry.kind === 'run' && entry.name.startsWith('e'),
      );
      if (lastKidRun !== -1 && firstParentRun !== -1) {
        expect(lastKidRun).toBeLessThan(firstParentRun);
      }
      const lastMemo = log.findLastIndex((entry) => entry.kind === 'memo');
      const firstRun = log.findIndex((entry) => entry.kind === 'run');
      if (lastMemo !== -1 && firstRun !== -1) {
        expect(lastMemo).toBeLessThan(firstRun);
      }

      // An effect that ran before cleans up once, before it runs again.
      const cleans = log.filter((entry) => entry.kind === 'clean').map((entry) => entry.name);
      const runNames = log.filter((entry) => entry.kind === 'run').map((entry) => entry.name);
      expect(cleans.toSorted()).toEqual(runNames.filter((name) => ran.has(name)).toSorted());
      for (const name of runNames) {
        ran.add(name);
      }
      states = next;
    }
  } finally {
    page.stop();
    dropLog();
  }
}

function byName(left: { name: string }, right: { name: string }): number {
  return left.name.localeCompare(right.name);
}

describe('update order across components', () => {
  // A child gets every new prop before its memos compute, so a memo that reads two props that
  // change together runs once with both new values. Child effects run before parent effects.
  it('runs the memos and effects of a child once, with every prop new', async () => {
    await assertProperty(
      arbitraryGraph({ writer: false }).chain((spec) =>
        fc.record({
          spec: fc.constant(spec),
          child: arbitraryChild(spec),
          steps: arbitrarySteps(spec, 3),
        }),
      ),
      ({ spec, child, steps }) => playChild(spec, child, steps),
      { runs: pageRuns() },
    );
  }, 300_000);
});
