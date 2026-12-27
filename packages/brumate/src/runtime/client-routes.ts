// What the core needs to read the pages that client navigation adds. Only
// `navigate.ts` writes the attributes that this module reads, so the loader
// imports it when it navigates or finds such a record, and a page that never
// navigates does not load it. Importing it sets the core's `record` hook.
//
// It reads the core with `import()`, as `rpc.ts` does, and imports nothing
// else. A static import of the core would make the package build move the
// core into a chunk behind a module that only re-exports it, and a static
// import of `shared.ts` would split that module out of the core of a page.
// The core is loaded already, or loads with this module.

import type * as Client from './client.ts';
import type { Scope } from './client.ts';
import type { FieldKind, PageState, ScopeId, ScopeState } from './shared.ts';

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
  const { fields, references, holders } = ids;
  const seen = new Set<object>();
  function shiftValue(value: unknown): unknown {
    // A reference is copied with its own fields, and its scope moved.
    for (const type of references) {
      if (value instanceof type) {
        const moved = Object.assign(Object.create(Object.getPrototypeOf(value)), value, {
          scope: shiftId(value.scope, by),
        });
        // Children name the scope where the server rendered them too.
        if (moved.at !== undefined) {
          moved.at = shiftId(moved.at, by);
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
        if (store.o) {
          store.o = [shiftId(store.o[0], by), ...store.o.slice(1)] as [ScopeId, ...number[]];
        }
        store.v = shiftValue(store.v);
      }
      return value;
    }
    // A later record settles it, with a value whose IDs move too.
    if (value instanceof Promise) {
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
          value[index] = shiftValue(item);
        }
      } else if (Object.getPrototypeOf(value) === Object.prototype) {
        for (const [key, item] of Object.entries(value)) {
          (value as Record<string, unknown>)[key] = shiftValue(item);
        }
      }
    }
    return value;
  }
  function shiftField(field: unknown, kind: FieldKind): unknown {
    if (kind === 'id') {
      return shiftId(field as ScopeId, by);
    }
    if (kind === 'ids') {
      return mapValues(field as object, (id) => shiftId(id as ScopeId, by));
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
    result[shiftId(readId(key), by)] = moved as ScopeState;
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
    return value;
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
  function resolve(id: ScopeId | undefined): ScopeId | undefined {
    return id === undefined ? undefined : (alias.get(id) ?? id);
  }
  const result: PageState = {};
  // The `#portal`s that the kept layouts wrote again, by the data of their start comments.
  const copies = new Set<string>();
  for (const [key, record] of Object.entries(value)) {
    // The new page renders the kept layouts again. Their scopes are not added.
    const id = readId(key);
    if (kept(id)) {
      result[id] = { ...record, p: resolve(record.p), o: resolve(record.o) };
    } else {
      copies.add(`P${key}`);
    }
  }
  removePortals(copies);
  return result;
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
    return (partial) => (partial ? leaveRoutes() : leavePage());
  },
);
