// @vitest-environment happy-dom
/**
 * Scopes that a block closes (SCP-01, SCP-04, SCP-20), driven without a page.
 *
 * A destroy runs the cleanups and stops of each scope once, what a scope holds before the scope,
 * siblings in the order they were added. A closed block shows no error of what it waited for.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { destroy } from '../../../src/runtime/client/scopes.ts';
import { configure, scopes } from '../../../src/runtime/client/state.ts';
import type { Scope } from '../../../src/runtime/client/state.ts';
import { fillSettled } from '../../../src/runtime/client/waits.ts';
import { assertProperty } from '../support/run.ts';
import { idle } from '../support/idle.ts';

afterEach(() => {
  scopes.clear();
  vi.restoreAllMocks();
});

/** For each scope after the first, a number that picks its parent among the ones before. */
const tree = fc.array(fc.nat(), { maxLength: 8 });

describe('a destroy of a scope', () => {
  it('runs each cleanup and stop once, children first and in their order', async () => {
    await assertProperty(tree, (picks) => {
      scopes.clear();
      const log: string[] = [];
      const made: Scope[] = [];
      const held: number[][] = [];
      for (let id = 0; id <= picks.length; id++) {
        const parent = id === 0 ? undefined : made[picks[id - 1]! % id];
        const scope: Scope = { id: id + 1, k: 0, s: [], p: parent };
        scope.cleanups = new Map([['e0', () => log.push(`clean ${id}`)]]);
        scope.stops = [() => log.push(`stop ${id}`)];
        scopes.set(scope.id, scope);
        made.push(scope);
        held.push([]);
        if (parent) {
          (parent.children ??= new Set()).add(scope);
          held[(parent.id as number) - 1]!.push(id);
        }
      }
      // What is in a scope comes before the scope, so the order is that of a walk, parents last.
      const expected: string[] = [];
      function walk(id: number): void {
        for (const child of held[id]!) {
          walk(child);
        }
        expected.push(`clean ${id}`, `stop ${id}`);
      }
      walk(0);
      destroy(made[0]!);
      expect(log).toEqual(expected);
      // A second destroy of any of them does nothing.
      for (const scope of made) {
        destroy(scope);
      }
      expect(log).toEqual(expected);
      expect(scopes.size).toBe(0);
    });
  });

  it('shows no error of a value that the scope waited for', async () => {
    const errors: unknown[] = [];
    configure({ listen: () => {}, load: () => undefined, onError: (error) => errors.push(error) });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const open: Scope = { id: 1, k: 0, s: [] };
    const closed: Scope = { id: 2, k: 0, s: [] };
    scopes.set(1, open);
    scopes.set(2, closed);
    const rejects: ((error: Error) => void)[] = [];
    for (const scope of [open, closed]) {
      fillSettled(scope, [new Promise((_, fail) => rejects.push(fail))], () => {});
    }
    destroy(closed);
    rejects[0]!(new Error('open'));
    rejects[1]!(new Error('closed'));
    await idle();
    expect(errors).toEqual([new Error('open')]);
  });
});
