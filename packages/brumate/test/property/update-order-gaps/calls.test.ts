// @vitest-environment happy-dom
// oxlint-disable vitest/no-conditional-expect, vitest/expect-expect -- The properties assert in helper functions.
/**
 * Calls of function props and setters while code loads (ORD-14), without a page.
 *
 * Invariants (the header of `call` in `references.ts`, decisions.md, code loading):
 * - The code of each module loads once, however many calls need it, and starts when a call
 *   first needs it, whatever the order in which modules answer.
 * - Calls start in the order that they were made, whatever the order in which their code loads.
 *   A call whose code fails to load is rejected and does not hold back the later ones.
 * - `callNow` runs at once, never before a call made earlier has started, and only for a
 *   module that has loaded. When nothing waits it runs whenever the module has loaded.
 */
import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';

interface Module {
  /** Milliseconds until the code answers. */
  delay: number;
  fail: boolean;
}

type Op =
  | { kind: 'call'; module: number; arg: number }
  | { kind: 'now'; module: number; arg: number }
  | { kind: 'quiet' };

/** Failing modules are drawn apart, so they stay rare and the shrinker can see them. */
const arbitraryModules: fc.Arbitrary<Module[]> = fc.array(
  fc.record({
    delay: fc.integer({ min: 0, max: 8 }),
    fail: fc.constantFrom(false, false, false, true),
  }),
  { minLength: 1, maxLength: 4 },
);

function pause(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

/**
 * Runs a step and collects the rejections that no one handled at the time. The test runner
 * would fail the file on them, and a browser reports each one as `unhandledrejection`.
 */
async function collectRejections(run: () => Promise<void>): Promise<unknown[]> {
  const unhandled: unknown[] = [];
  const saved = process.listeners('unhandledRejection');
  process.removeAllListeners('unhandledRejection');
  const collect = (reason: unknown): void => {
    unhandled.push(reason);
  };
  process.on('unhandledRejection', collect);
  try {
    await run();
    // The event fires after the microtasks of a turn.
    await pause(5);
  } finally {
    process.off('unhandledRejection', collect);
    for (const listener of saved) {
      process.on('unhandledRejection', listener);
    }
  }
  return unhandled;
}

function start(ran: number[], arg: number): number {
  ran.push(arg);
  return arg;
}

/** A fresh copy of the runtime, whose modules load after a delay or fail. `ran` gets each start. */
async function setUp(modules: Module[], ran: number[], loads = new Map<string, number>()) {
  // The waiting count, the previous call and the loads are module state.
  vi.resetModules();
  const references = await import('../../../src/runtime/client/references.ts');
  const state = await import('../../../src/runtime/client/state.ts');
  state.configure({
    listen: () => {},
    load: (id: string) => {
      loads.set(id, (loads.get(id) ?? 0) + 1);
      const module = modules[Number(id.slice(1))]!;
      return new Promise((done, fail) => {
        setTimeout(() => {
          if (module.fail) {
            fail(new Error(`chunk ${id} failed`));
            return;
          }
          done({
            id,
            props: {},
            g: {},
            f: (_scope: unknown, arg: number) => start(ran, arg),
          } as never);
        }, module.delay);
      });
    },
  } as Parameters<typeof state.configure>[0]);
  return references;
}

async function play(modules: Module[], ops: Op[]): Promise<void> {
  const started: number[] = [];
  const loads = new Map<string, number>();
  const references = await setUp(modules, started, loads);

  // What the ops that ran should leave in `started`, in the order they were made.
  const order: number[] = [];
  const results: Array<{ module: number; arg: number; result: Promise<unknown> }> = [];
  /** The modules that a call needed, so one that was needed and loaded is known. */
  const needed = new Set<number>();
  for (const op of ops) {
    if (op.kind === 'quiet') {
      // Every delay is shorter than this, so all loads and calls have settled.
      // oxlint-disable-next-line no-await-in-loop -- The ops run in order.
      await pause(25);
      continue;
    }
    const ref = `M${op.module}#f`;
    if (op.kind === 'call') {
      needed.add(op.module);
      results.push({
        module: op.module,
        arg: op.arg,
        result: references.call(ref, undefined, [op.arg]),
      });
      if (!modules[op.module]!.fail) {
        order.push(op.arg);
      }
      continue;
    }
    const before = started.length;
    const ran = references.callNow(ref, undefined, [op.arg]);
    if (ran) {
      // It ran at once, once, and the module had loaded.
      expect(started.length).toBe(before + 1);
      expect(started.at(-1)).toBe(op.arg);
      expect(needed.has(op.module) && !modules[op.module]!.fail).toBe(true);
      order.push(op.arg);
    } else {
      expect(started.length).toBe(before);
    }
  }
  await Promise.allSettled(results.map((entry) => entry.result));

  // Calls and setters that ran started in the order that they were made.
  expect(started).toEqual(order);
  // A call returns what the function returned, or the load error.
  const settled = await Promise.allSettled(results.map((entry) => entry.result));
  for (const [index, entry] of results.entries()) {
    const outcome = settled[index]!;
    if (modules[entry.module]!.fail) {
      expect(outcome.status).toBe('rejected');
      expect(String((outcome as PromiseRejectedResult).reason)).toContain(
        `chunk M${entry.module} failed`,
      );
    } else {
      expect(outcome).toEqual({ status: 'fulfilled', value: entry.arg });
    }
  }
  // The code of a module loads once, when a call first needs it, and only then.
  for (const [index] of modules.entries()) {
    expect(loads.get(`M${index}`) ?? 0).toBe(needed.has(index) ? 1 : 0);
  }
  // Nothing runs after the last op.
  await pause(5);
  expect(started).toEqual(order);
}

/** Fresh unique arguments, so a start is told from another. */
function numberOps(ops: Array<Omit<Op, 'arg'> | Op>): Op[] {
  let next = 0;
  return ops.map((op) => (op.kind === 'quiet' ? op : { ...op, arg: next++ })) as Op[];
}

describe('calls of function props and setters', () => {
  it('start in the order they were made, and load each module once', async () => {
    await assertProperty(
      fc.record({
        modules: arbitraryModules,
        ops: fc.array(
          fc.oneof(
            {
              weight: 6,
              arbitrary: fc.record({ kind: fc.constant<'call'>('call'), module: fc.nat(3) }),
            },
            {
              weight: 3,
              arbitrary: fc.record({ kind: fc.constant<'now'>('now'), module: fc.nat(3) }),
            },
            { weight: 2, arbitrary: fc.constant({ kind: 'quiet' as const }) },
          ),
          { minLength: 1, maxLength: 12 },
        ),
      }),
      async ({ modules, ops }) => {
        const placed = numberOps(
          ops.map((op) =>
            op.kind === 'quiet' ? op : { ...op, module: op.module % modules.length },
          ),
        );
        await collectRejections(() => play(modules, placed));
      },
      { runs: Math.min(Math.ceil(Number(process.env.FC_RUNS || 100) / 2), 500) },
    );
  }, 300_000);

  // At a quiet moment nothing waits: a setter of a loaded module runs at once, and one of a
  // module that never loaded, or failed to load, does not.
  it('runs a setter at once when its module has loaded and no call waits', async () => {
    await assertProperty(
      fc.record({
        modules: arbitraryModules,
        calls: fc.array(fc.nat(3), { maxLength: 4 }),
        asked: fc.nat(3),
      }),
      async ({ modules, calls, asked }) => {
        await collectRejections(async () => {
          const ran: number[] = [];
          const references = await setUp(modules, ran);
          const loaded = new Set<number>();
          const results: Promise<unknown>[] = [];
          for (const pick of calls) {
            const module = pick % modules.length;
            results.push(references.call(`M${module}#f`, undefined, [module]));
            if (!modules[module]!.fail) {
              loaded.add(module);
            }
          }
          await Promise.allSettled(results);
          await pause(25);
          const module = asked % modules.length;
          const before = ran.length;
          const now = references.callNow(`M${module}#f`, undefined, [100]);
          expect(now).toBe(loaded.has(module));
          expect(ran.length).toBe(before + (now ? 1 : 0));
        });
      },
      { runs: Math.min(Math.ceil(Number(process.env.FC_RUNS || 100) / 2), 500) },
    );
  }, 300_000);

  // Pinned counterexample (proposed fix-call-load-rejection). The code of a later call fails
  // while an earlier call still waits for its code. `call` holds the failing load in `loaded`
  // and no one handles it until the earlier call has started, so the browser reports
  // `unhandledrejection` and the dev tools show the error, though the call rejects as it should.
  // Fixed input: two modules, the first answers after 8 ms, the second fails at once.
  it.fails('reports no unhandled rejection for a call whose code fails to load', async () => {
    const ran: number[] = [];
    const modules: Module[] = [
      { delay: 8, fail: false },
      { delay: 0, fail: true },
    ];
    const unhandled = await collectRejections(async () => {
      const references = await setUp(modules, ran);
      const first = references.call('M0#f', undefined, [0]);
      const second = references.call('M1#f', undefined, [1]);
      await expect(second).rejects.toThrow('chunk M1 failed');
      await first;
    });
    expect(unhandled).toEqual([]);
  });
});
