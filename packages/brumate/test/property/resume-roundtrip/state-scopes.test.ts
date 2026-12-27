// @vitest-environment happy-dom
/**
 * State of scopes (RES-04, RES-05).
 *
 * The server writes scopes with the same kind, parent and shape as a group, and the core turns the
 * groups back into one record per scope (website/docs/page-format.md, "State"). The records come
 * out as they went in, for any order that a render made its number IDs in.
 *
 * The state is made up and written through the driver, because a compiled page cannot make every
 * shape of forest or every order of IDs. The items of a `#for` of a real page are checked in
 * `page-state.test.ts`.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { resumeScripts, writeState, writeStateWithSources } from './driver.ts';
import type { Resumed } from './driver.ts';
import { arbitraryForest, arbitraryList, buildForest, buildList } from './forest.ts';
import { differences } from './values.ts';
import { packState } from '../../../src/runtime/server.ts';
import { SOURCE } from '../../../src/runtime/shared.ts';
import type { ScopeId, ScopeState } from '../../../src/runtime/shared.ts';

/** The time that a property may take. `FC_RUNS=2000` needs minutes. */
const long = 3_600_000;

let page: Resumed | undefined;

afterEach(() => {
  page?.stop();
  page = undefined;
});

/** Checks that every scope of the input is in the page with its fields and its values. */
function expectScopes(resumed: Resumed, records: [ScopeId, ScopeState][]): void {
  expect(resumed.scopes.size).toBe(records.length);
  const observed: unknown[] = [];
  const expected: unknown[] = [];
  for (const [id, record] of records) {
    const scope = resumed.scopes.get(id);
    expect(scope, `scope ${id}`).toBeDefined();
    expect(scope!.k, `kind of ${id}`).toBe(record.k ?? 0);
    expect(scope!.m, `module of ${id}`).toBe(record.m);
    expect(scope!.p?.id, `parent of ${id}`).toBe(record.p);
    expect(scope!.o?.id, `owner of ${id}`).toBe(record.o);
    expect(scope!.c, `children of ${id}`).toEqual(record.c);
    observed.push(scope!.s, scope!.i);
    expected.push(record.s ?? [], record.i);
  }
  // One comparison of every value, so a value shared by two scopes must be shared after the read.
  expect(differences(observed, expected)).toBeUndefined();
}

describe('state of scopes', () => {
  // oxlint-disable-next-line vitest/expect-expect -- `expectScopes` holds the assertions.
  it(
    'RES-05: the records of a forest of scopes come out of the browser as they went in',
    async () => {
      await assertProperty(arbitraryForest(), async (spec) => {
        page?.stop();
        const { records, map } = buildForest(spec);
        page = await resumeScripts(await writeState(map));
        expectScopes(page, records);
      });
    },
    long,
  );

  it(
    'RES-05: the items of a list that is in the state are not written, and come from the list',
    async () => {
      await assertProperty(arbitraryList(), async (spec) => {
        page?.stop();
        const built = buildList(spec);
        // The group of items is the one that leaves its items out.
        const packed = packState(built.state, built.sources);
        const groups = (packed.g ?? []).filter((group) => (group[2] as number) & SOURCE);
        expect(groups.length).toBe(1);
        page = await resumeScripts(writeStateWithSources(built.state, built.sources));
        expectScopes(page, built.records);
        // Each item scope has the item at its place in the list that the page read.
        const read = Array.from(page.scopes.get(0)!.s[0] as Iterable<unknown>);
        for (const [index, id] of built.itemIds.entries()) {
          expect(Object.is(page.scopes.get(id)!.i, read[index])).toBe(true);
        }
      });
    },
    long,
  );

  it(
    'RES-04: the records come out the same for any order that the number IDs were made in',
    async () => {
      await assertProperty(arbitraryForest(), (spec) => {
        const { records, map } = buildForest(spec);
        // The order of the keys of an object: number IDs ascending, then the others as made.
        const numbers = records
          .filter(([id]) => typeof id === 'number')
          .toSorted((a, b) => (a[0] as number) - (b[0] as number));
        const strings = records.filter(([id]) => typeof id !== 'number');
        const canonical = new Map([...numbers, ...strings]);
        // The same records are in both maps, so what differs is the order of the output.
        const left = packState(map);
        const right = packState(canonical);
        expect(Object.keys(left)).toEqual(Object.keys(right));
        const kept = Object.keys(left).filter((key) => key !== 'g');
        expect(kept.filter((key) => !Object.is(left[key as never], right[key as never]))).toEqual(
          [],
        );
        expect(differences(left.g ?? [], right.g ?? [])).toBeUndefined();
      });
    },
    long,
  );
});
