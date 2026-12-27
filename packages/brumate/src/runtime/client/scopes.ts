// The tree of scopes: finding a scope, making one for markup that the client renders, and
// removing one with what it owns.

import { HAS_TEMPLATES, HAS_WINDOWS } from '../features.ts';
import { parseId } from '../shared.ts';
import type { ScopeId } from '../shared.ts';
import {
  MARKER,
  clear,
  insertedScopes,
  parkedRows,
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

export function descendants(scope: Scope, kind: number, result: Scope[] = []): Scope[] {
  for (const child of scope.children ?? []) {
    if (child.k === kind) {
      result.push(child);
    }
    descendants(child, kind, result);
  }
  return result;
}

export function destroy(scope: Scope): void {
  // A scope that already left has nothing to destroy, and IDs start again after a navigation, so
  // the markers with its ID can be those of another scope.
  if (scopes.get(scope.id) === scope) {
    // Those around it stay, also when the content of its portals shows their markup.
    destroyNodes(scope.p ?? scope.o, null, null, [scope]);
  }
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

/** The scope that holds another: the one that it renders in, else its parent or its owner. */
function holderOf(scope: Scope): Scope | undefined {
  return scope.t ?? scope.p ?? scope.o;
}

/**
 * Destroys the scopes in `roots`, those that inserts held before `end`, and those whose markup is
 * from `first` up to `end`, or to the last sibling, with all that they own and hold, but not
 * `scope` or those around it. The cleanups of a scope run after those of what it holds, and
 * siblings run in the order of the markup, where the content of a `#portal` is where the portal
 * is written.
 */
export function destroyNodes(
  scope: Scope | undefined,
  first: Node | null,
  end: Node | null,
  roots: Scope[] = [],
): void {
  if (scopes.size === 0) {
    return;
  }
  const above = new Set<Scope>();
  for (let current = scope; current; current = current.p ?? current.o) {
    above.add(current);
  }
  const leaving = new Set(roots);
  // The place of a scope is that of the last marker in it, so it goes after what it holds.
  const places = new Map<Scope, number>();
  let place = 0;
  const read = new Set<Scope>();

  function note(found: Scope | undefined): void {
    if (found && !above.has(found)) {
      leaving.add(found);
      for (let up: Scope | undefined = found; up && !above.has(up); up = holderOf(up)) {
        places.set(up, place);
      }
    }
  }

  function scan(from: Node | null, to: Node | null): void {
    // The scopes that inserts made before the end of the range, which may have no marker.
    if (to) {
      for (const found of insertedScopes.get(to) ?? []) {
        if (!above.has(found)) {
          leaving.add(found);
        }
      }
      insertedScopes.delete(to);
    }
    for (let node = from; node && node !== to; node = node.nextSibling) {
      const walker = document.createTreeWalker(
        node,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_COMMENT,
      );
      for (let current: Node | null = walker.currentNode; current; current = walker.nextNode()) {
        place++;
        // The top of a template's clone, which may name no scope itself.
        note(HAS_TEMPLATES ? templateNodes.get(current) : undefined);
        if (current.nodeType === 1) {
          // The rows that a windowed list holds out of view go at its spacer. Of a list that
          // stays, only those that the block removes.
          if (HAS_WINDOWS) {
            for (const row of parkedRows.get(current)?.() ?? []) {
              if (leaving.has(row.scope) || !above.has(row.scope.p!)) {
                scan(row.nodes.firstChild, null);
              }
            }
          }
          const key = (current as Element).getAttribute('b-b');
          if (key !== null) {
            note(scopes.get(parseId(key.slice(0, key.indexOf(':')))));
          }
          continue;
        }
        const data = (current as Comment).data;
        if (MARKER.test(data)) {
          note(scopes.get(parseId(data.slice(1).split(':')[0]!)));
        } else if (portals > 0 && data[0] === 'q') {
          // The place of a `#portal`: the kind of its body, and the scope that writes it.
          const [kind, id] = data.slice(1).split(':');
          const writer = scopes.get(parseId(id!));
          note(writer);
          // Of a scope that stays, such as the one of a block with no scope of its own, only
          // the portals that the block removes: its own, and those in children that a scope
          // which leaves inserted.
          for (const child of writer?.children ?? []) {
            if (
              child.k === Number(kind) &&
              (leaving.has(child) || !above.has(writer!) || isLeaving(child.t))
            ) {
              scanPortal(child);
            }
          }
        }
      }
    }
  }

  /** True if the scope leaves, or a scope that holds it does. */
  function isLeaving(found: Scope | undefined): boolean {
    for (let up = found; up && !above.has(up); up = holderOf(up)) {
      if (leaving.has(up)) {
        return true;
      }
    }
    return false;
  }

  /** Reads the markup of the body of a `#portal`, which is elsewhere in the page, once. */
  function scanPortal(body: Scope): void {
    const start = portals > 0 && !read.has(body) ? comments.get(`P${body.id}`) : undefined;
    if (start?.isConnected) {
      read.add(body);
      scan(start, rangeEnd(start));
    }
  }

  scan(first, end);
  // A set also gives what is added to it while it is read.
  for (const found of leaving) {
    for (const member of found.owned ?? []) {
      leaving.add(member);
    }
    for (const child of found.children ?? []) {
      leaving.add(child);
    }
    scanPortal(found);
  }
  // In the order of the markup, which also puts a holder after what it holds. A scope with no
  // place keeps its order, after those with one, so a holder also finishes its members first.
  const ordered = [...leaving].sort(
    (a, b) => (places.get(a) ?? Infinity) - (places.get(b) ?? Infinity),
  );
  const held = new Map<Scope, Scope[]>();
  for (const found of ordered) {
    const holder = holderOf(found);
    if (holder && leaving.has(holder)) {
      const members = held.get(holder);
      if (members) {
        members.push(found);
      } else {
        held.set(holder, [found]);
      }
    }
  }

  function finish(found: Scope): void {
    // Each scope goes once, after what it holds.
    if (!leaving.delete(found)) {
      return;
    }
    for (const member of held.get(found) ?? []) {
      finish(member);
    }
    // A scope that a cleanup already removed.
    if (scopes.get(found.id) !== found) {
      return;
    }
    // A cleanup that ran is deleted, so `removeScope` does not run it again.
    if (found.cleanups) {
      for (const [key, cleanup] of found.cleanups) {
        found.cleanups.delete(key);
        cleanup();
      }
    }
    // The content of a `#portal` is elsewhere in the page, so it is removed by its markers.
    const start = portals > 0 ? comments.get(`P${found.id}`) : undefined;
    if (start?.isConnected) {
      const stop = rangeEnd(start);
      clear(start, stop);
      start.remove();
      stop.remove();
    }
    removeScope(found);
    sweepIndexes();
  }

  for (const found of ordered) {
    finish(found);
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
