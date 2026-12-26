/**
 * Writes and memos that wait (ORD-12, ORD-16, ORD-20, ORD-21), driven without a page.
 *
 * The writes of one pass that wait for code run as one pass. A memo that read a loading value
 * stays pending. A stream writes to its memo only while no newer load has started.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configure, loadingValues, scopes } from '../../../src/runtime/client/state.ts';
import type { ClientModule, Scope } from '../../../src/runtime/client/state.ts';
import {
  NotReady,
  asyncMemo,
  enterEffect,
  get,
  memo,
  pass,
  pending,
  set,
  updated,
} from '../../../src/runtime/client/updates.ts';
import { idle } from '../support/idle.ts';

let scope: Scope;

beforeEach(() => {
  configure({ listen: () => {}, load: () => undefined, onError: () => {} });
  scope = { id: 1, k: 0, s: [] };
  scopes.set(1, scope);
  // The scope has no module, so the updates of its writes cannot load.
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  scopes.clear();
  vi.restoreAllMocks();
});

/** A stream that yields each value that the test pushes. */
function stream(): { values: AsyncIterable<string>; push: (value: string) => void } {
  const waiting: string[] = [];
  let wake: (() => void) | undefined;
  async function* read(): AsyncGenerator<string> {
    for (;;) {
      while (waiting.length > 0) {
        yield waiting.shift()!;
      }
      // oxlint-disable-next-line no-await-in-loop -- Each value waits for its push.
      await new Promise<void>((done) => (wake = done));
    }
  }
  return {
    values: read(),
    push(value) {
      waiting.push(value);
      wake?.();
    },
  };
}

describe('memos that wait', () => {
  it('keeps a memo pending while a value that it read loads', async () => {
    // A slot that holds a promise of a value that still loads.
    scope.s[0] = new Promise(() => {});
    memo(scope, 1, () => get(scope, 0));
    await idle();
    expect(pending(scope, 1)).toBe(true);
  });

  it('writes nothing of a stream once a newer load started', async () => {
    const first = stream();
    const second = stream();
    asyncMemo(scope, 0, Promise.resolve(first.values));
    first.push('first 1');
    await idle();
    expect(scope.s[0]).toBe('first 1');
    asyncMemo(scope, 0, Promise.resolve(second.values));
    second.push('second 1');
    await idle();
    first.push('first 2');
    await idle();
    expect(scope.s[0]).toBe('second 1');
  });

  it('runs the writes of one pass that waited for code as one pass', async () => {
    const runs: unknown[][] = [];
    // A module whose one update reads both slots.
    const module = {
      id: 'T',
      props: {},
      g: { 0: { 0: [[0, 'u0']], 1: [[0, 'u0']] } },
      u0: (target: Scope) => runs.push([...target.s]),
    } as unknown as ClientModule;
    configure({ listen: () => {}, load: () => Promise.resolve(module), onError: () => {} });
    scope.m = 'T';
    scope.s = [0, 0];
    pass(() => {
      set(scope, 0, 1);
      set(scope, 1, 1);
    });
    await updated();
    await idle();
    expect(runs).toEqual([[1, 1]]);
  });

  it('counts an async effect as running only up to its first await', async () => {
    const value = new Promise(() => {});
    loadingValues.add(value);
    scope.s[0] = value;
    const read: unknown[] = [];
    function note(): void {
      try {
        get(scope, 0);
      } catch (error) {
        read.push(error);
      }
    }
    await enterEffect(scope, 'e0', async () => {
      // A read here skips the run.
      note();
      await Promise.resolve();
      // A read here has no run to skip, so it fails with its own message.
      note();
    });
    expect(read[0]).toBeInstanceOf(NotReady);
    expect(read[1]).not.toBeInstanceOf(NotReady);
    expect((read[1] as Error).message).toContain('await $resolve(memo)');
  });
});
