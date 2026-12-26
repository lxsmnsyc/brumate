// @vitest-environment happy-dom
/**
 * A Map or a Set that reaches itself keeps the order of its entries (RES-01). The writer of the
 * state makes such an entry after the collection exists, so these cases have properties of their
 * own.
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

describe('collections that reach themselves', () => {
  // The entry that holds the map comes first, and stays first.
  it('RES-01: a Map that holds itself keeps the order of its entries', async () => {
    const map = new Map<unknown, unknown>();
    map.set(map, 1);
    map.set(null, 2);
    page = await resumeScripts(await writeState({ 0: { k: 0, s: [map] } }));
    expect(differences(page.scopes.get(0)!.s, [map])).toBeUndefined();
  });

  // The same for a Set. A `#for` over such a Set takes its items from the order that the page
  // read (see `groupSource` in runtime/server.ts and `unpackState` in runtime/client/resume.ts).
  it('RES-01: a Set that holds itself keeps the order of its members', async () => {
    const set = new Set<unknown>();
    set.add(set);
    set.add('x');
    page = await resumeScripts(await writeState({ 0: { k: 0, s: [set] } }));
    expect(differences(page.scopes.get(0)!.s, [set])).toBeUndefined();
  });

  // The general form: any graph where a Map or a Set reaches itself.
  it(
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
