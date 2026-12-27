// @vitest-environment happy-dom
/**
 * A promise in the state (RES-01, RES-02), with records that a made-up state writes.
 *
 * The values of a page go through `page-state.test.ts`, which compiles and renders a page. This
 * file uses the driver because it needs a state that holds a promise of the generated values, which
 * a first record writes pending and a later record settles, and a page of the compiler has no slot
 * for a promise that the test settles with a graph.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { resumeScripts, writeState } from './driver.ts';
import type { Resumed } from './driver.ts';
import { arbitraryGraph, buildGraph, differences } from './values.ts';

/** The time that a property may take. `FC_RUNS=2000` needs minutes. */
const long = 3_600_000;

let page: Resumed | undefined;

afterEach(() => {
  page?.stop();
  page = undefined;
});

describe('state values', () => {
  it(
    'RES-01: a promise in the state settles to the same value, shared with the slots of the first record',
    async () => {
      await assertProperty(arbitraryGraph(), async (graph) => {
        page?.stop();
        const values = buildGraph(graph);
        // The first record holds the values and a pending promise of the same values. A later
        // record settles it, and both records share their references.
        const scripts = await writeState({ 0: { k: 0, s: [Promise.resolve(values), values] } });
        expect(scripts.length).toBeGreaterThan(1);
        page = await resumeScripts(scripts);
        // The settled value is written in the slot when the promise resolves.
        await new Promise((resolve) => setTimeout(resolve, 0));
        const [settled, direct] = page.scopes.get(0)!.s;
        expect(differences(settled, values)).toBeUndefined();
        expect(differences(direct, values)).toBeUndefined();
        // The same arrays and objects: the references of the first record serve the later one.
        expect(differences([settled, direct], [values, values])).toBeUndefined();
      });
    },
    long,
  );
});
