// @vitest-environment happy-dom
/* oxlint-disable vitest/no-conditional-expect, vitest/no-standalone-expect -- A model test checks the page after the command that ran, so the checks follow the kind of command, and the harness class holds checks. */
/**
 * The memo state of scopes that go, on the runtime alone: no page, no compiled code. Scopes are
 * plain objects, and the test calls `memo`, `timed`, `memoSignal`, `resolve` and `destroy` as the
 * compiled code does (SCP-02, SCP-03; async-data.md, effects.md "Async effects").
 *
 * Each slot has one kind, set by its number: slot 0 loads a promise, slot 1 loads a promise
 * from a compute that takes the abort signal of the memo (what a server function call does),
 * slot 2 is debounced. The model keeps, for each live slot: the latest load, whether it is
 * pending, whether a timer waits, and the waits on it. It knows nothing of the tables.
 *
 * Rules of the model:
 *
 * - Only the latest load of a slot is written. A newer compute aborts the signal of the older one.
 * - A debounced slot is pending until its timer fires, and a start restarts the timer.
 * - A scope that is destroyed leaves nothing in `loads`, `loadingSlots`, `timers`,
 *   `memoControllers` and `waiters`, aborts the signals of its memos, stops its timers, rejects
 *   its waits with an `AbortError`, and writes nothing when a load settles later.
 *
 * Checks after each step: each table holds exactly the keys that the model expects, and every
 * wait is in the state that the model expects.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { destroy } from '../../../src/runtime/client/scopes.ts';
import {
  loadingSlots,
  loads,
  memoControllers,
  guesses,
  modules,
  scopes,
  setGuesses,
  timers,
  waiters,
} from '../../../src/runtime/client/state.ts';
import type { ClientModule, Scope } from '../../../src/runtime/client/state.ts';
import { memo, memoSignal, resolve, timed } from '../../../src/runtime/client/updates.ts';

const DEBOUNCE = 50;

interface Load {
  key: string;
  value: string;
  done: (value: string) => void;
  fail: (error: Error) => void;
  settled: boolean;
}

interface Wait {
  key: string;
  /** What the promise did: nothing yet, a value, or an error name. */
  outcome: string | undefined;
}

type Operation =
  | { kind: 'start'; scope: number; slot: number }
  | { kind: 'wait'; scope: number; slot: number }
  | { kind: 'settle'; pick: number; ok: boolean }
  | { kind: 'guess'; scope: number; slot: number }
  | { kind: 'advance' }
  | { kind: 'destroy'; scope: number };

interface Slot {
  /** The latest load, for slots 0 and 1. */
  latest: Load | undefined;
  /** The signal of the latest compute that took one. */
  signal: AbortSignal | undefined;
  /** A debounce timer waits. */
  due: boolean;
  /** A guess of an optimistic value is held for the slot. */
  guessed: boolean;
  /** The debounce was started once. */
  timed: boolean;
  /** The value that the slot holds. */
  value: string | undefined;
  /** The count of computes of a debounced slot. */
  computes: number;
}

interface Entry {
  scope: Scope;
  alive: boolean;
  slots: Slot[];
  /** The count of computes of each slot when the scope went. */
  frozen?: number[];
}

class Harness {
  entries: Entry[] = [];
  allLoads: Load[] = [];
  waits: Wait[] = [];
  /** The loads that were made, by key, in order, for the late settle of a scope that went. */
  private nextId = -1;
  private serial = 0;

  /** The model of the waits that a destroyed scope rejects, and the signals it must abort. */
  signals: { signal: AbortSignal; entry: Entry }[] = [];

  addScope(): void {
    // A component has all its slots from its first render, so `s` has a place for each.
    const scope: Scope = {
      id: this.nextId--,
      k: 1,
      m: 'fake',
      s: [undefined, undefined, undefined],
    };
    scopes.set(scope.id, scope);
    const slots: Slot[] = [];
    for (let slot = 0; slot < 3; slot++) {
      slots.push({
        latest: undefined,
        signal: undefined,
        due: false,
        guessed: false,
        timed: false,
        value: undefined,
        computes: 0,
      });
    }
    this.entries.push({ scope, alive: true, slots });
  }

  key(entry: Entry, slot: number): string {
    return `${entry.scope.id}:${slot}`;
  }

  private makeLoad(key: string): Load {
    const load: Load = {
      key,
      value: `v${this.serial++}`,
      done: () => {},
      fail: () => {},
      settled: false,
    };
    this.allLoads.push(load);
    return load;
  }

  /** The promise of a load. */
  private promiseOf(load: Load): Promise<string> {
    return new Promise<string>((done, fail) => {
      load.done = (value) => {
        load.settled = true;
        done(value);
      };
      load.fail = (error) => {
        load.settled = true;
        fail(error);
      };
    });
  }

  start(entry: Entry, slot: number): void {
    const state = entry.slots[slot]!;
    const key = this.key(entry, slot);
    if (slot === 2) {
      state.timed = true;
      state.due = true;
      timed(entry.scope, slot, DEBOUNCE, false, () => {
        state.computes++;
        return `d${state.computes}`;
      });
      return;
    }
    const load = this.makeLoad(key);
    const promise = this.promiseOf(load);
    // A newer compute aborts the signal of the older one.
    if (slot === 1) {
      const outer = state.signal;
      state.signal = undefined;
      memo(entry.scope, slot, () => {
        const signal = memoSignal();
        state.signal = signal;
        if (signal) {
          this.signals.push({ signal, entry });
        }
        return promise;
      });
      expect(outer === undefined || outer.aborted, 'the older signal is aborted').toBe(true);
    } else {
      memo(entry.scope, slot, () => promise);
    }
    // A load that settles with an error is handled by the memo, so no rejection is unhandled.
    promise.catch(() => {});
    state.latest = load;
  }

  /** What the model says a read of the slot gives, and whether the slot is pending. */
  pending(entry: Entry, slot: number): boolean {
    const state = entry.slots[slot]!;
    return slot === 2 ? state.due : state.latest !== undefined && !state.latest.settled;
  }

  wait(entry: Entry, slot: number): Wait {
    const wait: Wait = { key: this.key(entry, slot), outcome: undefined };
    this.waits.push(wait);
    const scope = entry.scope;
    resolve(
      scope,
      () => loadingSlots.has(wait.key),
      () => scope.s[slot],
    ).then(
      (value) => {
        wait.outcome = `value:${String(value)}`;
      },
      (error: Error) => {
        wait.outcome = error.name;
      },
    );
    return wait;
  }

  pendingLoads(): Load[] {
    return this.allLoads.filter((load) => !load.settled);
  }

  entryOf(key: string): Entry {
    const id = Number(key.slice(0, key.lastIndexOf(':')));
    return this.entries.find((entry) => entry.scope.id === id)!;
  }
}

function arbitraryOperation(): fc.Arbitrary<Operation> {
  const scope = fc.nat(3);
  const slot = fc.nat(2);
  return fc.oneof(
    {
      weight: 6,
      arbitrary: fc
        .record({ scope, slot })
        .map(({ scope: s, slot: t }): Operation => ({ kind: 'start', scope: s, slot: t })),
    },
    {
      weight: 3,
      arbitrary: fc
        .record({ scope, slot })
        .map(({ scope: s, slot: t }): Operation => ({ kind: 'wait', scope: s, slot: t })),
    },
    {
      weight: 5,
      arbitrary: fc
        .record({ pick: fc.nat(20), ok: fc.boolean() })
        .map(({ pick, ok }): Operation => ({ kind: 'settle', pick, ok })),
    },
    {
      weight: 2,
      arbitrary: fc
        .record({ scope, slot })
        .map(({ scope: s, slot: t }): Operation => ({ kind: 'guess', scope: s, slot: t })),
    },
    { weight: 2, arbitrary: fc.constant<Operation>({ kind: 'advance' }) },
    {
      weight: 3,
      arbitrary: scope.map((value): Operation => ({ kind: 'destroy', scope: value })),
    },
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  modules.set('fake', { g: [] } as unknown as ClientModule);
  // The guesses of `$optimistic` values, which `removeScope` also drops by key.
  setGuesses({ map: new Map(), same: () => false, reset: () => {} });
});

afterEach(() => {
  vi.useRealTimers();
  modules.delete('fake');
  scopes.clear();
  loads.clear();
  loadingSlots.clear();
  timers.clear();
  memoControllers.clear();
  waiters.clear();
  guesses?.map.clear();
});

function checkTables(harness: Harness): void {
  const expected = {
    loads: new Set<string>(),
    loadingSlots: new Set<string>(),
    timers: new Set<string>(),
    memoControllers: new Set<string>(),
    guesses: new Set<string>(),
  };
  let waiting = 0;
  for (const entry of harness.entries) {
    if (!entry.alive) {
      continue;
    }
    for (const [slot, state] of entry.slots.entries()) {
      const key = harness.key(entry, slot);
      if (state.latest !== undefined) {
        expected.loads.add(key);
      }
      if (harness.pending(entry, slot)) {
        expected.loadingSlots.add(key);
      }
      if (state.timed) {
        expected.timers.add(key);
      }
      if (state.guessed) {
        expected.guesses.add(key);
      }
      if (slot === 1 && state.signal !== undefined) {
        expected.memoControllers.add(key);
      }
    }
  }
  for (const wait of harness.waits) {
    if (wait.outcome === undefined) {
      waiting++;
    }
  }
  expect([...loads.keys()].toSorted(), 'loads').toEqual([...expected.loads].toSorted());
  expect([...loadingSlots].toSorted(), 'loadingSlots').toEqual(
    [...expected.loadingSlots].toSorted(),
  );
  expect([...timers.keys()].toSorted(), 'timers').toEqual([...expected.timers].toSorted());
  expect([...memoControllers.keys()].toSorted(), 'memoControllers').toEqual(
    [...expected.memoControllers].toSorted(),
  );
  expect([...guesses!.map.keys()].toSorted(), 'guesses').toEqual([...expected.guesses].toSorted());
  expect(waiters.size, 'waiters').toBe(waiting);
  // A scope that went leaves no timer behind, not only a timer that does nothing when it fires.
  let due = 0;
  for (const entry of harness.entries) {
    due += entry.alive && entry.slots[2]!.due ? 1 : 0;
  }
  expect(vi.getTimerCount(), 'timers that wait').toBe(due);
  for (const { signal, entry } of harness.signals) {
    // The signal of a scope that went is aborted. A live one may be aborted by a newer compute.
    if (!entry.alive) {
      expect(signal.aborted, 'the signal of a scope that went').toBe(true);
    }
  }
}

/** Lets the promises that the step settled run their continuations. */
async function flush(): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
}

describe('memo state of scopes that go', () => {
  // SCP-02 and SCP-03: what a destroyed scope may leave in a table is nothing.
  it('leaves nothing of a destroyed scope in the tables, and a late load writes nothing', async () => {
    await assertProperty(
      fc.record({
        count: fc.integer({ min: 1, max: 3 }),
        operations: fc.array(arbitraryOperation(), { minLength: 1, maxLength: 24 }),
      }),
      async ({ count, operations }) => {
        // A case starts clean: an earlier case left timers and loads behind.
        scopes.clear();
        loads.clear();
        loadingSlots.clear();
        timers.clear();
        memoControllers.clear();
        waiters.clear();
        guesses?.map.clear();
        vi.clearAllTimers();
        const harness = new Harness();
        for (let made = 0; made < count; made++) {
          harness.addScope();
        }
        for (const operation of operations) {
          const entry =
            'scope' in operation
              ? harness.entries[operation.scope % Math.max(1, harness.entries.length)]
              : undefined;
          if (operation.kind === 'start') {
            if (entry?.alive) {
              harness.start(entry, operation.slot);
            }
          } else if (operation.kind === 'wait') {
            if (entry?.alive) {
              const wait = harness.wait(entry, operation.slot);
              // A wait on a slot that is not pending resolves at once.
              if (!harness.pending(entry, operation.slot)) {
                // oxlint-disable-next-line no-await-in-loop -- Each step depends on the one before.
                await flush();
                expect(wait.outcome, 'a wait with nothing pending').toBe(
                  `value:${entry.slots[operation.slot]!.value}`,
                );
              }
            }
          } else if (operation.kind === 'settle') {
            const pool = harness.pendingLoads();
            if (pool.length > 0) {
              const load = pool[operation.pick % pool.length]!;
              const owner = harness.entryOf(load.key);
              const slot = Number(load.key.slice(load.key.lastIndexOf(':') + 1));
              const state = owner.slots[slot]!;
              const latest = owner.alive && state.latest === load;
              const before = owner.scope.s[slot];
              // The latest load of a live slot resolves, since its error is the slot's.
              if (operation.ok || latest) {
                load.done(load.value);
              } else {
                load.fail(new Error('late'));
              }
              // oxlint-disable-next-line no-await-in-loop
              await flush();
              if (latest) {
                state.value = load.value;
                expect(owner.scope.s[slot]).toBe(load.value);
                for (const wait of harness.waits) {
                  if (wait.key === load.key && wait.outcome === undefined) {
                    wait.outcome = `value:${load.value}`;
                  }
                }
              } else {
                expect(owner.scope.s[slot], 'a late load writes nothing').toBe(before);
              }
            }
          } else if (operation.kind === 'guess') {
            if (entry?.alive) {
              const key = harness.key(entry, operation.slot);
              guesses!.map.set(key, { scope: entry.scope, slot: operation.slot });
              entry.slots[operation.slot]!.guessed = true;
            }
          } else if (operation.kind === 'advance') {
            // oxlint-disable-next-line no-await-in-loop
            await vi.advanceTimersByTimeAsync(DEBOUNCE + 1);
            for (const live of harness.entries) {
              // The timer of a scope that went is stopped: it computes nothing.
              if (live.frozen) {
                expect(
                  live.slots.map((state) => state.computes),
                  'a stopped timer computes',
                ).toEqual(live.frozen);
              }
              const state = live.slots[2]!;
              if (live.alive && state.due) {
                state.due = false;
                // A plain value that a memo computes drops the guess of its slot.
                state.guessed = false;
                state.value = `d${state.computes}`;
                expect(live.scope.s[2], 'the debounced value').toBe(state.value);
                for (const wait of harness.waits) {
                  if (wait.key === harness.key(live, 2) && wait.outcome === undefined) {
                    wait.outcome = `value:${state.value}`;
                  }
                }
              }
            }
          } else if (entry?.alive) {
            entry.frozen = entry.slots.map((state) => state.computes);
            destroy(entry.scope);
            entry.alive = false;
            for (const wait of harness.waits) {
              if (wait.key.startsWith(`${entry.scope.id}:`) && wait.outcome === undefined) {
                wait.outcome = 'AbortError';
              }
            }
            // oxlint-disable-next-line no-await-in-loop
            await flush();
          }
          // oxlint-disable-next-line no-await-in-loop
          await flush();
          checkTables(harness);
          for (const wait of harness.waits) {
            if (wait.outcome === 'AbortError') {
              continue;
            }
          }
        }
        // Everything settles, every scope goes: the tables are empty.
        for (const entry of harness.entries) {
          if (entry.alive) {
            destroy(entry.scope);
            entry.alive = false;
          }
        }
        await flush();
        for (const load of harness.pendingLoads()) {
          load.done(load.value);
        }
        await vi.advanceTimersByTimeAsync(DEBOUNCE + 1);
        for (const entry of harness.entries) {
          expect(entry.slots.map((state) => state.computes)).toEqual(
            entry.frozen ?? entry.slots.map((state) => state.computes),
          );
        }
        checkTables(harness);
        expect(scopes.size).toBe(0);
        for (const wait of harness.waits) {
          expect(wait.outcome, 'every wait ended').toBeDefined();
        }
      },
    );
  });
});
