// oxlint-disable vitest/no-conditional-expect, vitest/valid-expect, no-await-in-loop -- A check applies only when the model says a result is kept, and expect takes the seed context as a message.
// SVC-02: calls with the same arguments while one runs share that run, and a result of `cached`
// is dropped after `revalidate` of one of its tags and never after a tag it does not have.
// The model is a map from arguments to a result with an end time and a "dropped" flag. Its rules
// come from website/docs/reference-server.md and the doc comment of `cached`, not from the code.
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { cached, memoryStore, revalidate, setCacheStore } from '../../../src/runtime/cache.ts';

let clock = 0;

beforeEach(() => {
  clock = 1_700_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  setCacheStore(memoryStore());
});

afterEach(() => {
  vi.restoreAllMocks();
  setCacheStore(memoryStore());
});

const TAGS = ['t0', 't1', 't2'];
const ARGS = [0, 1, 2, 3];

type Op =
  | { kind: 'call'; arg: number }
  | { kind: 'revalidate'; tags: string[] }
  | { kind: 'wait'; seconds: number };

const arbitraryOp: fc.Arbitrary<Op> = fc.oneof(
  { weight: 5, arbitrary: fc.constantFrom(...ARGS).map((arg): Op => ({ kind: 'call', arg })) },
  {
    weight: 2,
    arbitrary: fc
      .uniqueArray(fc.constantFrom(...TAGS, 'other'), { minLength: 1, maxLength: 3 })
      .map((tags): Op => ({ kind: 'revalidate', tags })),
  },
  {
    weight: 2,
    arbitrary: fc.integer({ min: 0, max: 40 }).map((seconds): Op => ({ kind: 'wait', seconds })),
  },
);

const arbitraryScenario = fc.record({
  maxAge: fc.integer({ min: 1, max: 60 }),
  // The tags of each argument.
  tagsOf: fc.tuple(...ARGS.map(() => fc.uniqueArray(fc.constantFrom(...TAGS), { maxLength: 3 }))),
  ops: fc.array(arbitraryOp, { maxLength: 30 }),
});

let names = 0;

describe('cached properties', () => {
  it('returns a kept result until it ages out or one of its tags is revalidated, and runs the function again then', async () => {
    await assertProperty(arbitraryScenario, async ({ maxAge, tagsOf, ops }) => {
      let runs = 0;
      const compute = cached(
        async (arg: number) => {
          runs++;
          // Each run has its own value, so a kept result and a new one differ.
          return { arg, run: runs, at: new Date(clock) };
        },
        { maxAge, name: `scenario-${names++}`, tags: (arg) => tagsOf[arg]! },
      );
      const kept = new Map<number, { run: number; until: number }>();
      let modelRuns = 0;
      for (const op of ops) {
        if (op.kind === 'wait') {
          clock += op.seconds * 1000;
        } else if (op.kind === 'revalidate') {
          await revalidate(...op.tags);
          // Only a result that has one of these tags goes.
          for (const arg of ARGS) {
            if (tagsOf[arg]!.some((tag) => op.tags.includes(tag))) {
              kept.delete(arg);
            }
          }
          // A revalidation in the same millisecond as the next call still drops the result.
        } else {
          const entry = kept.get(op.arg);
          const expectFresh = entry !== undefined && clock < entry.until;
          const value = await compute(op.arg);
          if (expectFresh) {
            expect(value.run).toBe(entry.run);
          } else {
            modelRuns++;
            kept.set(op.arg, { run: modelRuns, until: clock + maxAge * 1000 });
            expect(value.run).toBe(modelRuns);
          }
          expect(value.arg).toBe(op.arg);
          expect(value.at).toBeInstanceOf(Date);
          expect(runs).toBe(modelRuns);
        }
      }
    });
  });

  it('shares one run between calls with the same arguments while it runs, and not between other arguments', async () => {
    await assertProperty(
      fc.record({
        calls: fc.array(fc.constantFrom(...ARGS), { minLength: 1, maxLength: 12 }),
        finishOrder: fc.shuffledSubarray(ARGS, { minLength: ARGS.length, maxLength: ARGS.length }),
      }),
      async ({ calls, finishOrder }) => {
        const started: number[] = [];
        const finish = new Map<number, (value: string) => void>();
        const compute = cached(
          (arg: number) =>
            new Promise<string>((done) => {
              started.push(arg);
              finish.set(arg, done);
            }),
          { maxAge: 30, name: `shared-${names++}` },
        );
        const pending = calls.map((arg) => compute(arg));
        // Let every call reach its run.
        await vi.waitFor(() => expect(started.length).toBe(new Set(calls).size));
        // One run for each distinct argument, however many calls.
        expect(started.toSorted()).toEqual([...new Set(calls)].toSorted());
        for (const arg of finishOrder) {
          finish.get(arg)?.(`value ${arg}`);
        }
        const values = await Promise.all(pending);
        for (const [index, arg] of calls.entries()) {
          expect(values[index]).toBe(`value ${arg}`);
        }
        expect(started).toHaveLength(new Set(calls).size);
      },
      { runs: 50 },
    );
  });

  it('gives each caller its own copy of a shared or kept result', async () => {
    await assertProperty(
      fc.record({
        callers: fc.integer({ min: 2, max: 5 }),
        items: fc.array(fc.integer(), { maxLength: 4 }),
      }),
      async ({ callers, items }) => {
        const compute = cached(async () => ({ items: [...items] }), {
          maxAge: 30,
          name: `copy-${names++}`,
        });
        const results = await Promise.all(Array.from({ length: callers }, () => compute()));
        for (const [index, result] of results.entries()) {
          result.items.push(index);
        }
        // Mutations by one caller reach neither the others nor the kept result.
        for (const [index, result] of results.entries()) {
          expect(result.items).toEqual([...items, index]);
        }
        expect(await compute()).toEqual({ items });
      },
    );
  });

  it('does not keep a failure, and a caller after it runs the function again', async () => {
    await assertProperty(
      fc.array(fc.boolean(), { minLength: 1, maxLength: 10 }),
      async (outcomes) => {
        let runs = 0;
        const compute = cached(
          async () => {
            const fails = outcomes[runs++ % outcomes.length]!;
            if (fails) {
              throw new Error('down');
            }
            return runs;
          },
          { maxAge: 30, name: `failure-${names++}` },
        );
        let expectedRuns = 0;
        let held: number | undefined;
        for (let call = 0; call < outcomes.length; call++) {
          if (held !== undefined) {
            // oxlint-disable-next-line no-await-in-loop -- Calls come one after the other.
            expect(await compute()).toBe(held);
            continue;
          }
          const fails = outcomes[expectedRuns++ % outcomes.length]!;
          if (fails) {
            // oxlint-disable-next-line no-await-in-loop -- Calls come one after the other.
            await expect(compute()).rejects.toThrow('down');
          } else {
            // oxlint-disable-next-line no-await-in-loop -- Calls come one after the other.
            held = await compute();
          }
          expect(runs).toBe(expectedRuns);
        }
      },
    );
  });

  it('gives every caller of a shared run that rejects the same rejection, keeps nothing, and runs again on the next call', async () => {
    await assertProperty(fc.integer({ min: 2, max: 8 }), async (callers) => {
      let runs = 0;
      const failure = new Error('down');
      const compute = cached(
        async () => {
          runs++;
          // Wait a turn, so every caller joins the run.
          await Promise.resolve();
          if (runs === 1) {
            throw failure;
          }
          return runs;
        },
        { maxAge: 30, name: `shared-failure-${names++}` },
      );
      const settled = await Promise.allSettled(Array.from({ length: callers }, () => compute()));
      expect(runs).toBe(1);
      for (const result of settled) {
        expect(result).toEqual({ status: 'rejected', reason: failure });
      }
      // Nothing was stored, so the next call runs the function again and then keeps its result.
      expect(await compute()).toBe(2);
      expect(await compute()).toBe(2);
      expect(runs).toBe(2);
    });
  });

  // Proposed fix node `cache-revalidate-running`. Remove `.fails` when it lands.
  it.fails('does not give a call after revalidate the value of a run that began before it', async () => {
    // Seed 20261209, shrunk input: {"arg":0,"extraTags":[]}. The call after `revalidate('t0')` joins the run that
    // began before it, and gets the value from before the revalidation, since the key of the
    // shared run ignores tag versions.
    await assertProperty(
      fc.record({
        arg: fc.constantFrom(...ARGS),
        extraTags: fc.uniqueArray(fc.constantFrom('t1', 't2'), { maxLength: 2 }),
      }),
      async ({ arg, extraTags }) => {
        const started: string[] = [];
        const finish: ((value: string) => void)[] = [];
        const compute = cached(
          (_arg: number) =>
            new Promise<string>((done) => {
              started.push(`run ${started.length}`);
              finish.push(done);
            }),
          { maxAge: 30, name: `revalidate-running-${names++}`, tags: () => ['t0', ...extraTags] },
        );
        const before = compute(arg);
        await vi.waitFor(() => expect(started).toHaveLength(1));
        await revalidate('t0');
        const after = compute(arg);
        // The first run is still going. The call after the revalidation needs data from after it,
        // so a second run must start. Let the call reach its run before the first one ends.
        await new Promise((resolve) => setTimeout(resolve, 0));
        finish[0]!('before revalidate');
        await new Promise((resolve) => setTimeout(resolve, 0));
        finish[1]?.('after revalidate');
        expect(await before).toBe('before revalidate');
        expect(await after).toBe('after revalidate');
      },
      { runs: 20 },
    );
  });
});
