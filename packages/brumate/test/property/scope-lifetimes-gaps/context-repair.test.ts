// @vitest-environment happy-dom
/* oxlint-disable vitest/no-conditional-expect -- A model test checks the runtime after the step that ran, so the checks follow the kind of step. */
/**
 * Repair of the reads of `$store` that come from a source (the `z` exports of a component), when
 * a page resumes (SCP-13), on the runtime alone.
 *
 * Rules (context.ts `resumeStoreReads`, website/docs stores): after the code of the component has
 * loaded, each read subscribes its slot to the store that the source gives. A store whose value
 * differs from the slot, which holds what the server rendered, writes the slot, and what reads
 * the slots of one scope runs once for the scope, even if several slots changed. Resume never
 * calls `set` of a store. A scope that went before the code loaded subscribes to nothing. A store
 * that changes after resume writes the slot.
 *
 * Model: the slots of each scope with the server value and the value of the store. The test
 * counts the runs of one update function that reads every slot of its scope.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { resumeStoreReads } from '../../../src/runtime/client/context.ts';
import { destroy } from '../../../src/runtime/client/scopes.ts';
import { configure, loading, modules, scopes } from '../../../src/runtime/client/state.ts';
import type { ClientModule, Scope } from '../../../src/runtime/client/state.ts';
import type { StoreRead } from '../../../src/runtime/shared.ts';
import { plainScope, resetRuntime, turns } from './harness.ts';
import type { PlainScope } from './harness.ts';

beforeEach(() => {
  resetRuntime();
  loading.clear();
});

afterEach(() => {
  resetRuntime();
  loading.clear();
});

/** A store that counts what the runtime does to it. */
class Spy {
  value: number;
  sets = 0;
  subscribes = 0;
  listeners = new Set<(value: number) => void>();

  constructor(value: number) {
    this.value = value;
  }

  get = (): number => this.value;

  subscribe = (listener: (value: number) => void): (() => void) => {
    this.subscribes++;
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  set = (value: number): void => {
    this.sets++;
    this.value = value;
  };
}

interface Plan {
  /** For each scope: the server value of each slot, and the value of the store now. */
  scopes: { server: number; store: number }[][];
  /** Scopes removed after the reads were sent, before the code loaded. */
  gone: number[];
  /** A write by a store after resume: scope, slot and value. */
  later: { scope: number; slot: number; value: number }[];
}

const plan: fc.Arbitrary<Plan> = fc.record({
  scopes: fc.array(
    fc.array(
      fc.record({ server: fc.integer({ min: 0, max: 3 }), store: fc.integer({ min: 0, max: 3 }) }),
      {
        minLength: 1,
        maxLength: 3,
      },
    ),
    { minLength: 1, maxLength: 4 },
  ),
  gone: fc.array(fc.nat(3), { maxLength: 2 }),
  later: fc.array(
    fc.record({ scope: fc.nat(3), slot: fc.nat(2), value: fc.integer({ min: 4, max: 9 }) }),
    { maxLength: 3 },
  ),
});

describe('repair of reads from a source (SCP-13)', { timeout: 120_000 }, () => {
  it('repairs each scope in one pass, subscribes once, and never calls set', async () => {
    await assertProperty(plan, async ({ scopes: shapes, gone, later }) => {
      resetRuntime();
      loading.clear();
      const runs = new Map<number, number>();
      const spies: Spy[][] = shapes.map((slots) => slots.map(({ store }) => new Spy(store)));
      // A component with one update that reads every slot of its scope.
      const module = {
        id: 'M',
        props: {},
        g: { 1: { 0: [[1, 'u']], 1: [[1, 'u']], 2: [[1, 'u']] } },
        u: (scope: Scope) => runs.set(Number(scope.id), (runs.get(Number(scope.id)) ?? 0) + 1),
        // One source for each scope and slot: the link is `scope * 10 + slot`.
        z: new Proxy([], {
          get: (_target, name) => {
            const link = Number(name);
            if (Number.isNaN(link)) {
              return undefined;
            }
            return () => spies[Math.floor(link / 10)]![link % 10]!;
          },
        }),
      };
      configure({ load: () => Promise.resolve(module as unknown as ClientModule) } as never);
      const made: PlainScope[] = shapes.map((slots, index) =>
        plainScope(index + 1, { k: 1, m: 'M', s: slots.map(({ server }) => server) }),
      );
      const reads = (scope: Scope): StoreRead[] =>
        shapes[Number(scope.id) - 1]!.map(
          (_, slot) =>
            [
              (Number(scope.id) - 1) * 10 + slot,
              slot,
              undefined,
              undefined,
            ] as unknown as StoreRead,
        );
      resumeStoreReads(made, reads);
      const removed = new Set<number>();
      for (const pick of gone) {
        const scope = made[pick % made.length]!;
        if (scopes.get(scope.id) === scope) {
          destroy(scope);
          removed.add(scope.id);
        }
      }
      await turns(6);
      for (const [index, scope] of made.entries()) {
        const slots = shapes[index]!;
        if (removed.has(scope.id)) {
          // It went before its code loaded: nothing subscribed, nothing written.
          for (const spy of spies[index]!) {
            expect(spy.subscribes, `scope ${scope.id} went`).toBe(0);
          }
          expect(runs.get(scope.id) ?? 0).toBe(0);
          continue;
        }
        let changed = 0;
        for (const [slot, { server, store }] of slots.entries()) {
          const spy = spies[index]![slot]!;
          expect(spy.subscribes, `subscribes of ${scope.id}:${slot}`).toBe(1);
          expect(spy.sets, `sets of ${scope.id}:${slot}`).toBe(0);
          // The slot holds the value of the store now.
          expect(scope.s[slot], `slot ${scope.id}:${slot}`).toBe(store);
          if (server !== store) {
            changed++;
          }
        }
        // One run for the scope when any slot changed, even if several did.
        expect(runs.get(scope.id) ?? 0, `runs of ${scope.id}`).toBe(changed > 0 ? 1 : 0);
      }
      // A store that changes after resume writes its slot.
      for (const step of later) {
        const index = step.scope % made.length;
        const slots = shapes[index]!;
        const slot = step.slot % slots.length;
        if (removed.has(made[index]!.id)) {
          continue;
        }
        const spy = spies[index]![slot]!;
        for (const listener of spy.listeners) {
          listener(step.value);
        }
        spy.value = step.value;
        // oxlint-disable-next-line no-await-in-loop -- Each write must settle before the next.
        await turns(2);
        expect(made[index]!.s[slot], 'a later write').toBe(step.value);
        expect(spy.sets).toBe(0);
      }
      expect(modules.size).toBeGreaterThan(0);
    });
  });
});
