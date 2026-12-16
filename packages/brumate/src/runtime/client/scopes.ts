// The tree of scopes: finding a scope, making one for markup that the client renders, and
// removing one with what it owns.

import { HAS_TEMPLATES } from '../features.ts';
import { parseId } from '../shared.ts';
import type { ScopeId } from '../shared.ts';
import {
  MARKER,
  clear,
  insertedScopes,
  portals,
  rangeEnd,
  rendered,
  sweepIndexes,
} from './blocks.ts';
import type { Render } from './branches.ts';
import { loadComponent } from './code.ts';
import {
  comments,
  guesses,
  hiding,
  insertedChildren,
  loadingSlots,
  loads,
  memoControllers,
  scopes,
  templateNodes,
  waiters,
  timers,
} from './state.ts';
import type { Scope } from './state.ts';

// Scopes that the client creates get negative IDs, so they never match IDs
// from state records that the server streams later.
export let nextId: number = -1;

/** Starts the IDs of the scopes that the client makes again, for a new page. */
export function resetIds(): void {
  nextId = -1;
}

export function findRoot(scope: Scope): Scope {
  let current = scope;
  while (current.p) {
    current = current.p;
  }
  return current;
}

/** Counts changes to the scope tree, so `run` knows when the descendants it found are out of date. */
export let treeChanges: number = 0;

/** Counts a change to the scope tree that `addScopes` makes. */
export function treeChanged(): void {
  treeChanges++;
}

export function descendants(scope: Scope, kind: number, result: Scope[] = []): Scope[] {
  for (const child of scope.children ?? []) {
    if (child.k === kind) {
      result.push(child);
    }
    descendants(child, kind, result);
  }
  return result;
}

export function destroy(scope: Scope, ranks?: Map<Scope, number>): void {
  // A scope that a block already removed, such as one that is both owned and in the range.
  if (scopes.get(scope.id) !== scope) {
    return;
  }
  // The components that it rendered have no parent, so they go through their owner. They and the
  // blocks go in the order of the markup, each after what is in it. Without the order of a closing
  // block, a component goes after the components that it holds.
  if (scope.owned?.size || scope.children?.size) {
    const members = [...(scope.owned ?? []), ...(scope.children ?? [])];
    if (ranks && members.length > 1) {
      members.sort(byRank(ranks));
    }
    for (const member of members) {
      if (!ranks) {
        for (const held of scope.owned ?? []) {
          if (held.t === member) {
            destroy(held);
          }
        }
      }
      destroy(member, ranks);
    }
  }
  // Its own cleanups run after those of what is in it. A cleanup that ran is deleted, so
  // `removeScope` does not run it again.
  if (scope.cleanups) {
    for (const [key, cleanup] of scope.cleanups) {
      scope.cleanups.delete(key);
      cleanup();
    }
  }
  // The content of a `#portal` is elsewhere in the page, so it is removed by its markers.
  const start = portals > 0 ? comments.get(`P${scope.id}`) : undefined;
  if (start?.isConnected) {
    const end = rangeEnd(start);
    // The components in it go too, such as children that a component inserted there.
    destroyRange(scope, start, end);
    clear(start, end);
    start.remove();
    end.remove();
  }
  removeScope(scope);
  sweepIndexes();
}

/** Compares scopes by their place in the markup. A scope with no place keeps its order, after. */
function byRank(ranks: Map<Scope, number>): (a: Scope, b: Scope) => number {
  return (a, b) => (ranks.get(a) ?? Infinity) - (ranks.get(b) ?? Infinity);
}

/**
 * Removes a scope from the page: its cleanups run, and its memo state goes,
 * so a load that settles later is not written. Its markup stays.
 */
export function removeScope(scope: Scope): void {
  if (scope.cleanups) {
    for (const cleanup of scope.cleanups.values()) {
      cleanup();
    }
  }
  for (const stop of scope.stops ?? []) {
    stop();
  }
  // The state of the slots that load or wait, which most scopes, such as rows of a list, have not.
  const waiting =
    memoControllers.size + timers.size + loads.size + loadingSlots.size + (guesses?.map.size ?? 0);
  for (let slot = 0; waiting > 0 && slot < scope.s.length; slot++) {
    const key = `${scope.id}:${slot}`;
    memoControllers.get(key)?.abort();
    memoControllers.delete(key);
    clearTimeout(timers.get(key)?.timer);
    timers.delete(key);
    loads.delete(key);
    loadingSlots.delete(key);
    guesses?.map.delete(key);
  }
  if (scope.h) {
    hiding?.bodies.delete(scope.h);
  }
  scopes.delete(scope.id);
  scope.gone = true;
  // A `$resolve` of a memo of the scope rejects.
  for (const [check, owner] of waiters) {
    if (owner === scope) {
      check();
    }
  }
  scope.p?.children?.delete(scope);
  scope.o?.owned?.delete(scope);
  treeChanges++;
}

/**
 * Removes the markup of a block of `scope`, between its markers, with the scopes in it: the
 * scopes of its kinds, and the scopes whose markup is in it. Those are the components that the
 * block rendered, whose owner can be `scope` itself, and the children that a component inserted
 * there. A scope that holds `scope` keeps its markers in the block, so it stays.
 */
export function removeBlock(
  scope: Scope,
  kinds: number[],
  start: Node,
  end: Node,
  keep: Scope[] = [],
): void {
  const bodies: Scope[] = [];
  for (const child of scope.children ?? []) {
    if (kinds.includes(child.k) && !keep.includes(child)) {
      bodies.push(child);
    }
  }
  destroyNodes(scope, start.nextSibling, end, bodies);
  clear(start, end);
}

/**
 * Destroys the scopes whose markup is between two nodes, such as the components of a block that
 * closes, but not the scope of the block or those around it.
 */
function destroyRange(scope: Scope, start: Node, end: Node): void {
  destroyNodes(scope, start.nextSibling, end);
}

/**
 * The scopes that inserts made before a node, which may have no
 * marker in their markup. The next close of the block takes them.
 */
export function takeInserted(key: Node | null): Scope[] | undefined {
  const held = key ? insertedScopes.get(key) : undefined;
  if (held) {
    insertedScopes.delete(key!);
  }
  return held;
}

/**
 * Destroys the scopes in `extra`, those that inserts held before `end`, and those whose markup
 * is from `first` up to `end`, or to the last sibling, in the order of the markup.
 */
export function destroyNodes(
  scope: Scope | undefined,
  first: Node | null,
  end: Node | null,
  extra: Scope[] = [],
): void {
  // A scope that an insert held has no marker, so it ranks like one in `extra`.
  const held = takeInserted(end);
  if (scopes.size === 0 || (first === end && !held && !extra.length)) {
    return;
  }
  const above = new Set<Scope>();
  for (let current = scope; current; current = current.p ?? current.o) {
    above.add(current);
  }
  for (const found of held ?? []) {
    if (!above.has(found)) {
      extra = [...extra, found];
    }
  }
  const inside = new Set<Scope>();
  const ranks = new Map<Scope, number>();
  // The place of a scope is that of its last marker, so it goes after what is in it. A scope
  // that holds it, or contains it, goes after that.
  let place = 0;
  function note(found: Scope | undefined): void {
    if (found && !above.has(found)) {
      inside.add(found);
      let depth = 0;
      for (let up: Scope | undefined = found; up && !above.has(up); up = up.t ?? up.p ?? up.o) {
        ranks.set(up, place + depth++ / 1e3);
      }
    }
  }
  for (let node = first; node && node !== end; node = node.nextSibling) {
    const walker = document.createTreeWalker(
      node,
      NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT,
    );
    for (let current: Node | null = walker.currentNode; current; current = walker.nextNode()) {
      place++;
      // The top of a template's clone, which may name no scope itself.
      note(HAS_TEMPLATES ? templateNodes.get(current) : undefined);
      if (current.nodeType === 1) {
        const key = (current as Element).getAttribute('b-b');
        if (key !== null) {
          note(scopes.get(parseId(key.slice(0, key.indexOf(':')))));
        }
      } else if (MARKER.test((current as Comment).data)) {
        note(scopes.get(parseId((current as Comment).data.slice(1).split(':')[0]!)));
      }
    }
  }
  const all = [...extra, ...inside];
  if (all.length > 1) {
    all.sort(byRank(ranks));
  }
  for (const found of all) {
    destroy(found, ranks);
  }
}

export function disposeKinds(scope: Scope, kinds: number[]): void {
  for (const child of Array.from(scope.children ?? [])) {
    if (kinds.includes(child.k)) {
      destroy(child);
    }
  }
}

/**
 * The component that holds a block of `scope` in its children, from the kind of the scope that
 * renders the component and the anchor of the component there, which the compiler gives.
 */
function findHolder(scope: Scope, kind?: number, anchor?: number): Scope | undefined {
  if (kind === undefined || anchor === undefined) {
    return undefined;
  }
  for (let current: Scope | undefined = scope; current; current = current.p) {
    if (current.k === kind) {
      const id = current.c?.[anchor];
      const holder = id === undefined ? undefined : scopes.get(id);
      // A component that passes its children on holds them where they are finally inserted.
      return holder?.f ?? holder;
    }
  }
  return undefined;
}

/**
 * A render of a body of a block in the children of a component, which renders as children that
 * the component inserted, so the scopes that it makes read the contexts there, as the scopes
 * that the server made do.
 */
export function inPlace(
  scope: Scope,
  render: Render | undefined,
  kind?: number,
  anchor?: number,
): Render | undefined {
  const holder = render && findHolder(scope, kind, anchor);
  if (!holder) {
    return render;
  }
  return (parent, item, index) => {
    const entry = { from: scope, at: holder };
    insertedChildren.push(entry);
    try {
      return render(parent, item, index);
    } finally {
      insertedChildren.splice(insertedChildren.indexOf(entry), 1);
    }
  };
}

export function resolveScope(scope: Scope | ScopeId | undefined): Scope | undefined {
  if (typeof scope === 'object') {
    return scope;
  }
  return scope === undefined ? undefined : scopes.get(scope);
}

/** Work that waits until rendered markup is in the page. */
export const afterInsert: (() => void)[] = [];

/** The scope that renders the next component, which becomes its owner. */
let owner: Scope | undefined;

// The helpers below are what the server's render context does, for markup that the client
// renders. Each is an export of its own, so a build keeps only those that its components call.

/** Creates a scope for markup that the client renders, and returns its ID. */
export function createScope(
  kind: number,
  parent?: Scope | ScopeId,
  module?: string,
  nodes?: number,
): number {
  const id = nextId--;
  const parentScope = resolveScope(parent);
  const created: Scope = { id, k: kind, p: parentScope, m: module, s: [] };
  // A clone keeps this many nodes on the scope, so the array does not grow.
  if (nodes) {
    // oxlint-disable-next-line unicorn/no-new-array -- A length, with no values written in yet.
    created.n = new Array(nodes);
  }
  rendered.push(created);
  // A component that the browser renders loads its code, as the components of the page do.
  if (module !== undefined) {
    loadComponent(module);
  }
  if (module !== undefined && owner) {
    created.o = owner;
    (owner.owned ??= new Set()).add(created);
    owner = undefined;
  }
  // A scope at the top of children that are inserted elsewhere finds its contexts there.
  const up = created.o ?? parentScope;
  for (let index = insertedChildren.length - 1; index >= 0; index--) {
    if (insertedChildren[index]!.from === up) {
      created.t = insertedChildren[index]!.at;
      break;
    }
  }
  if (parentScope) {
    (parentScope.children ??= new Set()).add(created);
  }
  treeChanges++;
  scopes.set(id, created);
  return id;
}

/**
 * The ID that `$id()` makes, as the server does. Client scope IDs are
 * negative, so they differ from the server's.
 */
export function makeId(scope: Scope | ScopeId, index: number): string {
  return `b${String(resolveScope(scope)!.id).replace(/\./g, '_')}-${index}`;
}

/** Sets the owner of the next component's root scope, or clears it. */
export function setOwner(scope: Scope | ScopeId | undefined): void {
  owner = resolveScope(scope);
}

/** The scope that `unbind` collects the promise props of its component in. */
export function sink(scope: ScopeId): Scope | undefined {
  return scopes.get(scope);
}
