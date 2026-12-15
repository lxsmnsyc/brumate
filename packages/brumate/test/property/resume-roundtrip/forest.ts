import * as fc from 'fast-check';
import type { ItemSource, StateMap } from '../../../src/runtime/server.ts';
import type { ScopeId, ScopeState } from '../../../src/runtime/shared.ts';
import { arbitraryGraph, buildGraph } from './values.ts';
import type { GraphSpec } from './values.ts';

// Generated state of a page: scopes of a few kinds that sit under each other, the way a render
// makes them. Scopes of one kind under one parent are written as a group, so a forest with many
// of them exercises the packing of `PackedState` (website/docs/page-format.md, "State").

export interface ScopeSpec {
  /** The distance from the ID of the scope before. */
  gap: number;
  /** `child`: a scope in a parent. `owner`: the root scope of a component. `inside`: in a `#loading` body. */
  shape: 'child' | 'owner' | 'inside';
  kind: number;
  /** Picks the parent or the owner among the scopes before. */
  parent: number;
  /** Picks the values of the slots from the pool. */
  slots: number[];
  item: 'none' | 'slot' | 'after';
  /** Picks the item from the pool. */
  itemFrom: number;
  children: boolean;
  /** Which of the `#loading` bodies the scope is in. */
  body: number;
}

export interface ForestSpec {
  graph: GraphSpec;
  scopes: ScopeSpec[];
  /** The order that the render made the scopes in: the entries of the map are in this order. */
  order: number[];
}

function arbitraryScope(): fc.Arbitrary<ScopeSpec> {
  return fc.record({
    gap: fc.integer({ min: 1, max: 3 }),
    shape: fc.constantFrom('child', 'child', 'child', 'owner', 'inside'),
    kind: fc.constantFrom(1, 1, 2, 3),
    parent: fc.nat(40),
    slots: fc.array(fc.nat(8), { maxLength: 2 }),
    item: fc.constantFrom('none', 'none', 'slot', 'after'),
    itemFrom: fc.nat(8),
    children: fc.boolean(),
    body: fc.constantFrom(0, 1),
  });
}

export function arbitraryForest(): fc.Arbitrary<ForestSpec> {
  return fc.record({
    graph: arbitraryGraph(),
    scopes: fc.array(arbitraryScope(), { minLength: 1, maxLength: 12 }),
    order: fc.array(fc.nat(1000), { minLength: 13, maxLength: 13 }),
  });
}

/** The records of a forest in creation order, and the same records in the order of `order`. */
export interface Forest {
  records: [ScopeId, ScopeState][];
  /** A map of the records, entered in a shuffled order that still keeps the `inside` scopes in creation order. */
  map: StateMap;
}

export function buildForest(spec: ForestSpec): Forest {
  const pool = buildGraph(spec.graph);
  const at = (index: number): unknown => pool[index % pool.length];
  const records: [ScopeId, ScopeState][] = [[0, { k: 0, s: [at(0)] }]];
  const numeric: number[] = [0];
  const inside = new Map<number, { ids: ScopeId[]; next: number }>();
  let id = 0;
  for (const scope of spec.scopes) {
    const slots = scope.slots.map(at);
    const record: ScopeState = { k: scope.kind, s: slots };
    if (scope.item === 'slot') {
      record.i = at(scope.itemFrom);
      slots.unshift(record.i);
    } else if (scope.item === 'after') {
      record.i = at(scope.itemFrom);
    }
    if (scope.children) {
      record.c = { 0: id + 1 };
    }
    let key: ScopeId;
    if (scope.shape === 'inside') {
      const body = inside.get(scope.body) ?? { ids: [], next: 0 };
      inside.set(scope.body, body);
      body.next += scope.gap;
      key = `${5 + scope.body * 4}.${body.next}`;
      const parents: ScopeId[] = [...body.ids, ...numeric];
      record.p = parents[scope.parent % parents.length]!;
      body.ids.push(key);
    } else {
      id += scope.gap;
      key = id;
      const before = numeric[scope.parent % numeric.length]!;
      if (scope.shape === 'owner') {
        record.o = before;
        record.m = `M${scope.kind}`;
      } else {
        record.p = before;
      }
      numeric.push(id);
    }
    records.push([key, record]);
  }
  // Number IDs may come in any order, and the IDs inside a body keep the order that they were made in.
  const numbers = records.filter(([key]) => typeof key === 'number');
  const strings = records.filter(([key]) => typeof key !== 'number');
  const keyed = numbers.map((entry, index) => ({
    entry,
    rank: spec.order[index % spec.order.length]!,
  }));
  keyed.sort((a, b) => a.rank - b.rank);
  const map: StateMap = new Map();
  for (const { entry } of keyed) {
    map.set(entry[0], entry[1]);
  }
  for (const [key, record] of strings) {
    map.set(key, record);
  }
  return { records, map };
}

/** A list in a slot of the root scope, and scopes under the root that hold its items. */
export interface ListSpec {
  graph: GraphSpec;
  /** `array` or `set`. */
  list: 'array' | 'set';
  count: number;
  itemSlot: boolean;
  /** Scopes of other shapes between the items, which the group does not hold. */
  noise: boolean;
}

export function arbitraryList(): fc.Arbitrary<ListSpec> {
  return fc.record({
    graph: arbitraryGraph(),
    list: fc.constantFrom('array', 'set'),
    count: fc.integer({ min: 2, max: 4 }),
    itemSlot: fc.boolean(),
    noise: fc.boolean(),
  });
}

export interface BuiltList {
  records: [ScopeId, ScopeState][];
  state: Record<number, ScopeState>;
  sources: Map<ScopeId, ItemSource>;
  /** The items, in the order of the list. */
  items: unknown[];
  /** The IDs of the scopes of the items. */
  itemIds: number[];
}

/** The root scope holds the list in slot 0. Each item scope has the item of its place in the list. */
export function buildList(spec: ListSpec): BuiltList {
  const pool = buildGraph(spec.graph);
  // A Set holds each value once, so the items are the unique values of the pool, and a list of an
  // item scope for each of them.
  const unique: unknown[] = [];
  for (const value of pool) {
    if (!unique.some((other) => Object.is(other, value))) {
      unique.push(value);
    }
  }
  while (unique.length < spec.count) {
    unique.push(`filler ${unique.length}`);
  }
  const wanted = unique.slice(0, Math.max(spec.count, 2));
  const list = spec.list === 'set' ? new Set(wanted) : wanted;
  // A Set keeps `0` for `-0`, so the items are what the list holds.
  const items = Array.from(list);
  const state: Record<number, ScopeState> = { 0: { k: 0, s: [list] } };
  const records: [ScopeId, ScopeState][] = [[0, state[0]!]];
  const sources = new Map<ScopeId, ItemSource>();
  const source: ItemSource = [0, 0];
  const itemIds: number[] = [];
  let id = 0;
  for (const [index, item] of items.entries()) {
    id += 1;
    if (spec.noise && index === 1) {
      state[id] = { k: 9, p: 0, s: [`noise ${index}`] };
      records.push([id, state[id]!]);
      id += 1;
    }
    const record: ScopeState = spec.itemSlot
      ? { k: 5, p: 0, s: [item, `row ${index}`], i: item }
      : { k: 5, p: 0, s: [`row ${index}`], i: item };
    state[id] = record;
    records.push([id, record]);
    sources.set(id, source);
    itemIds.push(id);
  }
  return { records, state, sources, items, itemIds };
}
