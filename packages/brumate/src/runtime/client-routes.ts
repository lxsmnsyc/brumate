// What the core needs to read the pages that client navigation adds. Only
// `navigate.ts` writes the attributes that this module reads, so the loader
// imports it when it navigates or finds such a record, and a page that never
// navigates does not load it. Importing it sets the core's `record` hook.
//
// It reads the core with `import()`, as `rpc.ts` does, and imports nothing
// else but the constants of `features.ts`. A static import of the core would make the package build move the
// core into a chunk behind a module that only re-exports it, and a static
// import of `shared.ts` would split that module out of the core of a page.
// The core is loaded already, or loads with this module.

import { HAS_STORES } from './features.ts';
import type * as Client from './client.ts';
import type { Scope } from './client.ts';
import type { Store } from './store.ts';
import type { FieldKind, PageState, ScopeId, ScopeState } from './shared.ts';

const DEV = (import.meta as { env?: { DEV?: boolean } }).env?.DEV;

/** The parts of the core that this module uses. */
type Core = Pick<typeof Client, 'hooks' | 'removeScope' | 'scopeIds' | 'scopes'>;

/** Reads an ID, as `parseId` in `shared.ts` does. This module imports no code of its own. */
function readId(text: string): ScopeId {
  return /^-?\d+$/.test(text) ? Number(text) : text;
}

/** Reads a list of scope IDs from text. An empty item is left out when `skipEmpty` is set. */
function readIds(text: string, separator: string, skipEmpty: boolean): ScopeId[] {
  const ids: ScopeId[] = [];
  for (const part of text.split(separator)) {
    if (skipEmpty && !part) {
      continue;
    }
    ids.push(readId(part));
  }
  return ids;
}

/** Adds a number to an ID, as `shiftId` in `shared.ts` does. */
function shiftId(id: ScopeId, by: number): ScopeId {
  if (typeof id === 'number') {
    return id + by;
  }
  const dot = id.indexOf('.');
  return `${Number(id.slice(0, dot)) + by}${id.slice(dot)}`;
}

/** Makes an object with the same keys and the values that `map` returns. */
function mapValues(object: object, map: (value: unknown) => unknown): object {
  const entries: [string, unknown][] = [];
  for (const [key, value] of Object.entries(object)) {
    entries.push([key, map(value)]);
  }
  return Object.fromEntries(entries);
}

/** Adds a number to the scope IDs of a state record, in the places that the table names. */
export function shiftState(ids: Core['scopeIds'], state: PageState, by: number): PageState {
  const result: PageState = {};
  const move = (id: ScopeId): ScopeId => shiftId(id, by);
  for (const [key, record] of Object.entries(moveState(ids, state, move, true))) {
    result[move(readId(key))] = record;
  }
  return result;
}

/**
 * Changes the scope IDs that state records hold, and keeps their keys. `whole` also changes
 * those of stores and of the values that promises settle with. Without it, only the fields of
 * the records and the references change: a copy of a store would take the place of the store
 * that its live scope holds.
 */
function moveState(
  ids: Core['scopeIds'],
  state: PageState,
  move: (id: ScopeId) => ScopeId,
  whole: boolean,
): PageState {
  const { fields, references, holders } = ids;
  const seen = new Set<object>();
  function shiftValue(value: unknown): unknown {
    // A reference is copied with its own fields, and its scope moved.
    for (const type of references) {
      if (value instanceof type) {
        const moved = Object.assign(Object.create(Object.getPrototypeOf(value)), value, {
          scope: move(value.scope),
        });
        // Children name the scope where the server rendered them too.
        if (moved.at !== undefined) {
          moved.at = move(moved.at);
        }
        return moved;
      }
    }
    // A holder is copied with every field moved.
    for (const type of holders) {
      if (value instanceof type) {
        return Object.assign(
          Object.create(Object.getPrototypeOf(value)),
          mapValues(value, shiftValue),
        );
      }
    }
    // A store keeps its identity, so it moves in place: its origin, and its value, which can
    // hold references.
    // The mark is the one of `isStore` in `store.ts`, which this module does not import.
    if ((value as { k?: unknown } | null)?.k === 'brumate.store') {
      const store = value as { o?: [ScopeId, ...number[]]; v: unknown };
      if (!seen.has(store)) {
        seen.add(store);
        // Its origin names its scope: a copy keeps it, so it is found and replaced.
        if (store.o && whole) {
          store.o = [move(store.o[0]), ...store.o.slice(1)] as [ScopeId, ...number[]];
        }
        store.v = shiftValue(store.v);
      }
      return value;
    }
    // A later record settles it, with a value whose IDs move too.
    if (whole && value instanceof Promise) {
      return value.then(shiftValue);
    }
    if (typeof value === 'object' && value !== null && !seen.has(value)) {
      seen.add(value);
      if (Array.isArray(value)) {
        for (const [index, item] of value.entries()) {
          // A hole stays a hole.
          if (!(index in value)) {
            continue;
          }
          const next = shiftValue(item);
          // Only a change writes, since an object that is frozen cannot be written.
          if (next !== item) {
            value[index] = next;
          }
        }
      } else if (Object.getPrototypeOf(value) === Object.prototype) {
        for (const [key, item] of Object.entries(value)) {
          const next = shiftValue(item);
          if (next !== item) {
            (value as Record<string, unknown>)[key] = next;
          }
        }
      }
    }
    return value;
  }
  function shiftField(field: unknown, kind: FieldKind): unknown {
    if (kind === 'id') {
      return move(field as ScopeId);
    }
    if (kind === 'ids') {
      return mapValues(field as object, (id) => move(id as ScopeId));
    }
    if (kind === 'values') {
      const moved: unknown[] = [];
      for (const item of field as unknown[]) {
        moved.push(shiftValue(item));
      }
      return moved;
    }
    return kind === 'map' ? mapValues(field as object, shiftValue) : shiftValue(field);
  }
  const result: PageState = {};
  for (const [key, record] of Object.entries(state)) {
    const moved: Record<string, unknown> = { ...record };
    for (const [name, kind] of Object.entries(fields)) {
      if (moved[name] !== undefined && kind !== 'none') {
        moved[name] = shiftField(moved[name], kind);
      }
    }
    result[key] = moved as ScopeState;
  }
  return result;
}

/**
 * Removes the content of the portals whose start comments are listed, wherever it is: at the end of
 * the body, in the target of a portal, or in the head.
 */
function removePortals(starts: Set<string>): void {
  const found: ChildNode[] = [];
  const walker = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (starts.has((node as Comment).data)) {
      found.push(node as Comment);
    }
  }
  for (const start of found) {
    // The content of a portal can hold that of another, whose target is in it.
    let depth = 0;
    let following: ChildNode | null;
    for (let node: ChildNode | null = start; node; node = following) {
      following = node.nextSibling;
      const data = node.nodeType === 8 ? (node as Comment).data : '';
      node.remove();
      if (data === '/P') {
        depth--;
      } else if (/^P-?[\d.]+$/.test(data)) {
        depth++;
      }
      if (depth === 0) {
        break;
      }
    }
  }
}

/** Removes scopes and the scopes inside them, and runs their cleanups. */
function dropScopes(core: Core, roots: Set<ScopeId>): void {
  function inside(scope: Scope): boolean {
    for (let current: Scope | undefined = scope; current; current = current.p ?? current.o) {
      if (roots.has(current.id)) {
        return true;
      }
    }
    return false;
  }
  // The content of their portals is outside the routes, so it goes too.
  const portals = new Set<string>();
  // Deleting from a map while iterating it is safe.
  for (const scope of core.scopes.values()) {
    if (inside(scope)) {
      portals.add(`P${scope.id}`);
      core.removeScope(scope);
    }
  }
  removePortals(portals);
}

/**
 * The copies of the kept layouts that later records can name, by the ID that their response gave
 * them, with the live scope that each is a copy of. A later page starts above these IDs. They stay
 * until a full page: a route that a later navigation keeps can still ask for a `#defer` body, which
 * names the copies of its own response.
 */
const renames = new Map<ScopeId, ScopeId>();

/**
 * The stores of copies that name no scope, with the live store that each stands for. One that two
 * places pair with two live stores stands for itself.
 */
const liveStores = new WeakMap<object, object>();

/** True for a store, as `isContract` in `store.ts`, which this module does not import. */
function isStore(value: unknown): value is Partial<Store<unknown>> {
  const found = value as { get?: unknown; subscribe?: unknown } | null | undefined;
  return typeof found?.get === 'function' && typeof found.subscribe === 'function';
}

/** True for a plain object, as the state holds them. */
function isPlain(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
  );
}

/**
 * Walks a value that a copy provides beside the value of its live scope, and pairs the stores that
 * are under the same keys. A store of `store()` or `bridge()` names no scope, so only its keys
 * find the live one. The position in an array does not: an item can have moved.
 */
function pairStores(copy: unknown, live: unknown, seen: Set<unknown>): void {
  if (copy === live) {
    return;
  }
  if (isStore(copy)) {
    if (isStore(live)) {
      const known = liveStores.get(copy);
      liveStores.set(copy, known === undefined || known === live ? live : copy);
      if (!seen.has(copy)) {
        seen.add(copy);
        pairStores(copy.v, live.v, seen);
      }
    }
  } else if (!seen.has(copy) && isPlain(copy) && isPlain(live)) {
    seen.add(copy);
    for (const key of Object.keys(copy)) {
      pairStores(copy[key], live[key], seen);
    }
  }
}

/** In development, the stores that the copies hold, to tell when a route keeps one. */
const copiedStores = new WeakSet<object>();
let warned = false;

/** Notes every store in a value that a copy provides. */
function noteStores(value: unknown, seen: Set<unknown>): void {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return;
  }
  seen.add(value);
  if (isStore(value)) {
    copiedStores.add(value);
    noteStores(value.v, seen);
    return;
  }
  let items: Iterable<unknown> = [];
  if (value instanceof Map || value instanceof Set) {
    items = value.values();
  } else if (Array.isArray(value) || isPlain(value)) {
    items = Object.values(value);
  }
  for (const item of items) {
    noteStores(item, seen);
  }
}

/**
 * The live store that a store of a copy stands for, or `value` itself. A store of `$toStore` names
 * its scope and site, and only they find it: a later response can name a copy without the record
 * of its scope. Any other store is found by its keys.
 */
function liveStore(core: Core, value: Partial<Store<unknown>>): unknown {
  if (!value.o) {
    return liveStores.get(value) ?? value;
  }
  const id = renames.get(value.o[0]);
  const scope = id === undefined ? undefined : (core.scopes.get(id) as Scope | undefined);
  return scope?.st?.[value.o[1]] ?? value;
}

/**
 * Puts live stores in place of those of copies, in a value that a new scope holds. A frozen object
 * or array that needs one is made again, and `seen` has the new value for its other holders.
 */
function keepStores(core: Core, value: unknown, seen: Map<unknown, unknown>): unknown {
  if (seen.has(value)) {
    return seen.get(value);
  }
  if (isStore(value)) {
    const live = liveStore(core, value);
    if (live !== value) {
      return live;
    }
    if (DEV && !warned && copiedStores.has(value)) {
      warned = true;
      console.warn(
        'A route holds a copy of a store of its layout, such as one in an array, a Map or a Set. After a navigation it does not reach the layout. A store of $toStore, or a store under a key of the context value, does.',
      );
    }
    // A store of the new route can hold a kept one.
    seen.set(value, value);
    const held = keepStores(core, value.v, seen);
    if (held !== value.v) {
      value.v = held;
    }
    return value;
  }
  seen.set(value, value);
  if (Array.isArray(value) || isPlain(value)) {
    let record = value as Record<string, unknown>;
    // Only a change writes, so an object with getters stays as it is.
    for (const key of Object.keys(record)) {
      const next = keepStores(core, record[key], seen);
      if (next !== record[key]) {
        if (Object.isFrozen(record)) {
          record = (Array.isArray(record) ? [...record] : { ...record }) as typeof record;
          seen.set(value, record);
        }
        record[key] = next;
      }
    }
    if (record !== value) {
      return Object.freeze(record);
    }
  } else if (value instanceof Map) {
    for (const [key, item] of value) {
      const next = keepStores(core, item, seen);
      if (next !== item) {
        value.set(key, next);
      }
    }
  } else if (value instanceof Set) {
    const items: unknown[] = [];
    let changed = false;
    for (const item of value) {
      const next = keepStores(core, item, seen);
      changed ||= next !== item;
      items.push(next);
    }
    // A set keeps the order of its items, so all of them are added again.
    if (changed) {
      value.clear();
      for (const item of items) {
        value.add(item);
      }
    }
  }
  return value;
}

/**
 * Gives the new scopes of a kept layout's routes the stores that the layout has, before any of
 * them is read. The stores of the copies are not linked, since their scopes are not in the page.
 */
function takeStores(core: Core, added: Scope[], made: Store<unknown>[]): void {
  if (renames.size === 0) {
    return;
  }
  for (let index = made.length - 1; index >= 0; index--) {
    if (renames.has(made[index]!.o![0])) {
      made.splice(index, 1);
    }
  }
  const seen = new Map<unknown, unknown>();
  for (const scope of added) {
    keepStores(core, scope.s, seen);
    keepStores(core, scope.v, seen);
    scope.i = keepStores(core, scope.i, seen);
  }
}

/**
 * Adds the scopes above each renamed scope. The page renders the components around a slot as the
 * response did, so the two chains of scopes that contexts are found in match step by step.
 */
function addAbove(core: Core, state: PageState, alias: Map<ScopeId, ScopeId>): void {
  // A loop over a map visits what it adds, so each chain is followed to its top.
  for (const [from, to] of alias) {
    const record = state[from];
    const scope = core.scopes.get(to) as Scope | undefined;
    const above = record?.t ?? record?.p ?? record?.o;
    const live = scope?.t ?? scope?.p ?? scope?.o;
    if (above === undefined || !live || alias.has(above)) {
      continue;
    }
    const next = state[above];
    if (next && (next.k ?? 0) === live.k && next.m === live.m) {
      alias.set(above, live.id);
    }
  }
}

/**
 * Gives records, and the handlers of the markup, the IDs of the live scopes in place of those of
 * their copies. A handler that a spread passed on names the scope of its owner after `@`.
 */
function rename(ids: Core['scopeIds'], state: PageState): PageState {
  if (renames.size === 0) {
    return state;
  }
  for (const element of document.querySelectorAll('[b-on*="@"]')) {
    const entries: string[] = [];
    for (const entry of element.getAttribute('b-on')!.split(' ')) {
      const [ref, scope, ...args] = entry.split('@') as [string, string | undefined, ...string[]];
      const live = scope === undefined ? undefined : renames.get(readId(scope));
      entries.push(live === undefined ? entry : [ref, live, ...args].join('@'));
    }
    element.setAttribute('b-on', entries.join(' '));
  }
  return moveState(ids, state, (id) => renames.get(id) ?? id, false);
}

/**
 * Removes the markers in the head that run code for copies of kept scopes. Theirs ran when the
 * page loaded, and no scope has these IDs.
 */
function removeMarkers(copies: Set<string>): void {
  // A copy, because removing an element removes it from the live list.
  // oxlint-disable-next-line unicorn/no-useless-spread
  for (const marker of [...document.head.querySelectorAll('template[b-b]')]) {
    if (copies.has(`P${marker.getAttribute('b-b')!.split(':')[0]}`)) {
      marker.remove();
    }
  }
}

/**
 * Reads the attributes that navigation set on a state record. A page whose
 * IDs started at another number, such as a prerendered file, has them moved
 * with `b-offset`. A page that replaced only some routes of the one before
 * it drops the old routes with `b-drop`, and adds only the scopes inside
 * `b-roots`, with the scopes of the kept layouts in place of the new
 * page's copies of them, by `b-alias`.
 */
function routeRecord(core: Core, script: Element, state: PageState): PageState {
  // Only records with scopes hold IDs. Later records settle promises, which `shiftState` wraps.
  const offset = Number(script.getAttribute('b-offset') ?? 0);
  const value = offset ? shiftState(core.scopeIds, state, offset) : state;
  const drop = script.getAttribute('b-drop');
  if (drop) {
    dropScopes(core, new Set(readIds(drop, ',', false)));
  }
  const list = script.getAttribute('b-roots');
  if (list === null) {
    return rename(core.scopeIds, value);
  }
  const roots = new Set(readIds(list, ',', true));
  const alias = new Map<ScopeId, ScopeId>();
  for (const pair of (script.getAttribute('b-alias') ?? '').split(',')) {
    if (!pair) {
      continue;
    }
    const [from, to] = readIds(pair, ':', false) as [ScopeId, ScopeId];
    alias.set(from, to);
  }
  function kept(id: ScopeId): boolean {
    for (let current: ScopeId | undefined = id; current !== undefined;) {
      if (roots.has(current)) {
        return true;
      }
      const record: ScopeState | undefined = value[current];
      current = record?.p ?? record?.o;
    }
    return false;
  }
  addAbove(core, value, alias);
  const seen = new Set<unknown>();
  for (const [from, to] of alias) {
    renames.set(from, to);
    if (HAS_STORES) {
      pairStores(value[from]?.v, (core.scopes.get(to) as Scope | undefined)?.v, seen);
    }
  }
  const result: PageState = {};
  // The `#portal`s that the kept layouts wrote again, by the data of their start comments.
  const copies = new Set<string>();
  const noted = new Set<unknown>();
  for (const [key, record] of Object.entries(value)) {
    // The new page renders the kept layouts again. Their scopes are not added.
    const id = readId(key);
    if (kept(id)) {
      result[id] = record;
    } else {
      copies.add(`P${key}`);
      if (DEV && HAS_STORES) {
        noteStores(record.v, noted);
      }
    }
  }
  removePortals(copies);
  removeMarkers(copies);
  return rename(core.scopeIds, result);
}

/**
 * Settles once the core reads records with this module, with the function
 * that forgets the page before navigation replaces it, or only stops reading
 * when layouts stay.
 */
export const ready: Promise<(partial: boolean) => void> = import('./client.ts').then(
  ({ hooks, leavePage, leaveRoutes, removeScope, scopeIds, scopes }) => {
    const core = {
      hooks,
      removeScope,
      scopeIds,
      scopes,
    };
    hooks.record = (script, state) => routeRecord(core, script, state);
    if (HAS_STORES) {
      hooks.stores = (added, made) => takeStores(core, added, made);
    }
    return (partial) => {
      if (partial) {
        leaveRoutes();
        return;
      }
      // The next page can use the IDs of this one again.
      renames.clear();
      leavePage();
    };
  },
);
