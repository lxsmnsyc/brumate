/**
 * Helpers for the model tests of the scope rows that no earlier test names. They drive the runtime
 * without a page: scopes are made with `createScope` or as plain objects, and the tables of the
 * runtime are emptied between cases.
 */
import {
  comments,
  elements,
  guesses,
  insertedChildren,
  loadingSlots,
  loads,
  memoControllers,
  modules,
  refs,
  scopes,
  timers,
  waiters,
} from '../../../src/runtime/client/state.ts';
import * as fc from 'fast-check';
import { afterInsert, resetIds, setOwner } from '../../../src/runtime/client/scopes.ts';
import { rendered, unindexed } from '../../../src/runtime/client/blocks.ts';
import type { Scope } from '../../../src/runtime/client/state.ts';

/** Empties every table of the client runtime that a scope can leave something in. */
export function resetRuntime(): void {
  scopes.clear();
  comments.clear();
  elements.clear();
  loads.clear();
  loadingSlots.clear();
  timers.clear();
  memoControllers.clear();
  waiters.clear();
  guesses?.map.clear();
  refs.clear();
  modules.clear();
  insertedChildren.length = 0;
  afterInsert.length = 0;
  rendered.length = 0;
  unindexed.length = 0;
  resetIds();
  // An owner that no component took, from a case that stopped between `setOwner` and its component.
  setOwner(undefined as unknown as Scope);
}

/** Throws when a condition fails, so a check can run inside a loop. */
export function check(ok: boolean, message: string): void {
  if (!ok) {
    throw new Error(message);
  }
}

/** A scope whose ID is a number, as the scopes of these tests have. */
export interface PlainScope extends Scope {
  id: number;
}

/** A scope as a plain object, as the page state makes it, and puts it in `scopes`. */
export function plainScope(id: number, extra: Partial<Scope> = {}): PlainScope {
  const scope: PlainScope = { id, k: 1, s: [], ...extra } as PlainScope;
  scopes.set(id, scope);
  return scope;
}

/** Links a child to its parent, as `addScopes` does. */
export function adopt(parent: Scope, child: Scope): void {
  child.p = parent;
  (parent.children ??= new Set()).add(child);
}

/** Waits some turns of the event loop, so promises that settle after a step have run. */
export async function turns(count = 3): Promise<void> {
  for (let turn = 0; turn < count; turn++) {
    // oxlint-disable-next-line no-await-in-loop -- Each turn must finish before the next starts.
    await new Promise((done) => setTimeout(done, 0));
  }
}

/** A forest of scopes: each has a parent, or an owner, or none, from an earlier scope. */
export interface ShapeEntry {
  link: 'parent' | 'owner' | 'none';
  up: number;
  root: string | undefined;
}

export const forest: fc.Arbitrary<{ shape: ShapeEntry[]; removals: string[] }> = fc.record({
  shape: fc.array(
    fc.record({
      link: fc.constantFrom('parent', 'owner', 'none'),
      up: fc.nat(30),
      root: fc.constantFrom<string | undefined>('A', 'B', 'C', undefined),
    }),
    { minLength: 1, maxLength: 14 },
  ),
  removals: fc.array(fc.constantFrom('A', 'B', 'C', 'D'), { minLength: 1, maxLength: 4 }),
});

export function build(shape: ShapeEntry[]): {
  made: PlainScope[];
  ran: Map<number, number>;
} {
  const made: PlainScope[] = [];
  const ran = new Map<number, number>();
  for (const [index, entry] of shape.entries()) {
    const scope = plainScope(index + 1, {
      r: entry.root,
      cleanups: new Map([['c', () => ran.set(index + 1, (ran.get(index + 1) ?? 0) + 1)]]),
    });
    if (index > 0 && entry.link !== 'none') {
      const above = made[entry.up % index]!;
      if (entry.link === 'parent') {
        adopt(above, scope);
      } else {
        scope.o = above;
        (above.owned ??= new Set()).add(scope);
      }
    }
    made.push(scope);
  }
  return { made, ran };
}

/** True when the scope or a scope above it, by parent or owner, is of the root. */
export function under(scope: Scope, accept: (scope: Scope) => boolean): boolean {
  for (let current: Scope | undefined = scope; current; current = current.p ?? current.o) {
    if (accept(current)) {
      return true;
    }
  }
  return false;
}
