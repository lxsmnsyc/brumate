// @vitest-environment happy-dom
/**
 * Counterexamples that the properties of this folder found. Each one is pinned with `it.fails`, so
 * a fix shows as a pass of the property here and the test is changed to a plain `it`. None is
 * fixed in this node. They are listed in the outcome of invariants-resume-roundtrip.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { resumeScripts, writeState } from './driver.ts';
import type { Resumed } from './driver.ts';
import { arbitraryGraph, buildGraph, differences, reachesItself } from './values.ts';

const long = 3_600_000;

let page: Resumed | undefined;

afterEach(() => {
  page?.stop();
  page = undefined;
});

describe('known gaps of the round trip', () => {
  // Counterexample: seed 20261209, shrunk input `m = new Map(); m.set(m, 1); m.set(null, 2)` as
  // the one slot of a scope. Expected the keys `[m, null]`. Found `[null, m]`: the code makes the
  // entries that do not hold the map first, and adds the entry that does after.
  // Proposed node: state-cycle-key-order.
  it.fails('RES-01: a Map that holds itself keeps the order of its entries', async () => {
    const map = new Map<unknown, unknown>();
    map.set(map, 1);
    map.set(null, 2);
    page = await resumeScripts(await writeState({ 0: { k: 0, s: [map] } }));
    expect(differences(page.scopes.get(0)!.s, [map])).toBeUndefined();
  });

  // The same for a Set that holds itself. Expected `[set, 'x']`. Found `['x', set]`.
  // A `#for` over such a Set takes its items from the order that the page read, so the items would
  // move (see `groupSource` in runtime/server.ts and `unpackState` in runtime/client/resume.ts).
  it.fails('RES-01: a Set that holds itself keeps the order of its members', async () => {
    const set = new Set<unknown>();
    set.add(set);
    set.add('x');
    page = await resumeScripts(await writeState({ 0: { k: 0, s: [set] } }));
    expect(differences(page.scopes.get(0)!.s, [set])).toBeUndefined();
  });

  // The general form: any graph where a Map or a Set reaches itself. Seed 20261209.
  it.fails(
    'RES-01: a Map or a Set that reaches itself keeps the order of its entries',
    async () => {
      await assertProperty(
        arbitraryGraph({ keyedCycles: true }).filter((spec) => reachesItself(spec)),
        async (graph) => {
          page?.stop();
          const values = buildGraph(graph);
          page = await resumeScripts(await writeState({ 0: { k: 0, s: values } }));
          expect(differences(page.scopes.get(0)!.s, values)).toBeUndefined();
        },
      );
    },
    long,
  );
});
