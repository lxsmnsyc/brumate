// @vitest-environment happy-dom
// oxlint-disable vitest/no-conditional-expect, vitest/valid-expect, no-await-in-loop -- A check applies only when the model says a result is kept, and expect takes the seed context as a message.
// SVC-01: a batched read returns for each key the value of the call of that key, whatever the
// order or number of keys; more than `limit` keys become several calls. The model is the doc
// comment of `batched` in runtime/batch.ts and website/docs/reference-server.md.
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { batched } from '../../../src/runtime/batch.ts';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The value that a read gives for a key. */
function valueOf(key: string): string {
  return `value of ${key}`;
}

/** A read of many keys that records each call. `broken` names keys that make a call fail. */
function reader(broken: Set<string> = new Set()) {
  const calls: string[][] = [];
  async function readMany(keys: string[]): Promise<Map<string, string>> {
    calls.push([...keys]);
    if (keys.some((key) => broken.has(key))) {
      throw new Error('read failed');
    }
    return new Map(keys.map((key) => [key, valueOf(key)]));
  }
  return { calls, readMany };
}

const NAMES = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

const arbitraryKeys = fc.array(fc.constantFrom<string[]>(...NAMES), {
  minLength: 1,
  maxLength: 25,
});

describe('batched properties', () => {
  it('gives each call the value of its own key, whatever the order and the repeats', async () => {
    await assertProperty(
      fc.record({ keys: arbitraryKeys, limit: fc.option(fc.integer({ min: 1, max: 8 })) }),
      async ({ keys, limit }) => {
        const { calls, readMany } = reader();
        const read = batched(readMany, (found, key: string) => found.get(key), {
          limit: limit ?? undefined,
        });
        const pending = keys.map((key) => read(key));
        await vi.advanceTimersByTimeAsync(0);
        const values = await Promise.all(pending);
        for (const [index, key] of keys.entries()) {
          expect(values[index]).toBe(valueOf(key));
        }
        // Every key of the moment is read once, no key twice, and no call is larger than the limit.
        const distinct = new Set(keys);
        const read1 = calls.flat();
        expect(read1.toSorted()).toEqual([...distinct].toSorted());
        for (const call of calls) {
          expect(call.length).toBeLessThanOrEqual(limit ?? Infinity);
          expect(new Set(call).size).toBe(call.length);
        }
        // More than `limit` keys become several calls, and never more calls than needed.
        expect(calls).toHaveLength(Math.ceil(distinct.size / (limit ?? distinct.size)));
      },
    );
  });

  it('tells keys apart by `key` when they are objects, and by their JSON by default', async () => {
    await assertProperty(
      fc.array(fc.record({ id: fc.integer({ min: 0, max: 4 }) }), {
        minLength: 1,
        maxLength: 15,
      }),
      async (keys) => {
        const readMany = vi.fn<(list: { id: number }[]) => Promise<number[]>>(async (list) =>
          list.map((key) => key.id * 2),
        );
        for (const options of [{}, { key: (key: { id: number }) => key.id }]) {
          readMany.mockClear();
          const read = batched(readMany, (_found, key: { id: number }) => key.id, options);
          const pending = Promise.all(keys.map((key) => read({ ...key })));
          await vi.advanceTimersByTimeAsync(0);
          const values = await pending;
          expect(values).toEqual(keys.map((key) => key.id));
          expect(readMany).toHaveBeenCalledTimes(1);
          expect(readMany.mock.calls[0]![0]).toHaveLength(new Set(keys.map((key) => key.id)).size);
        }
      },
      { runs: 30 },
    );
  });

  it('gathers the calls of `wait` milliseconds into one batch, and starts the next batch after the read', async () => {
    // Calls come at generated times. A batch opens at its first call and closes `wait` later.
    // Times are even and the wait is odd, so no call falls on the moment that a batch closes.
    await assertProperty(
      fc.record({
        wait: fc.integer({ min: 0, max: 6 }).map((half) => half * 2 + 1),
        calls: fc.array(
          fc.record({
            gap: fc.integer({ min: 0, max: 6 }).map((half) => half * 2),
            key: fc.constantFrom('a', 'b', 'c'),
          }),
          { minLength: 1, maxLength: 15 },
        ),
      }),
      async ({ wait, calls }) => {
        const { calls: reads, readMany } = reader();
        const read = batched(readMany, (found, key: string) => found.get(key), { wait });
        const pending: Promise<string | undefined>[] = [];
        // The model: which batch does each call join?
        const batches: Set<string>[] = [];
        let open: { until: number; keys: Set<string> } | undefined;
        let time = 0;
        for (const { gap, key } of calls) {
          // oxlint-disable-next-line no-await-in-loop -- Time moves between calls.
          await vi.advanceTimersByTimeAsync(gap);
          time += gap;
          if (!open || time > open.until) {
            open = { until: time + wait, keys: new Set() };
            batches.push(open.keys);
          }
          open.keys.add(key);
          pending.push(read(key));
        }
        await vi.advanceTimersByTimeAsync(wait + 1);
        const values = await Promise.all(pending);
        for (const [index, { key }] of calls.entries()) {
          expect(values[index]).toBe(valueOf(key));
        }
        expect(reads.map((keys) => new Set(keys))).toEqual(batches);
      },
    );
  });

  it('rejects only the calls of a failed read or of a lookup that throws', async () => {
    await assertProperty(
      fc.record({
        keys: arbitraryKeys,
        limit: fc.integer({ min: 1, max: 8 }),
        broken: fc.uniqueArray(fc.constantFrom<string[]>(...NAMES), {
          maxLength: 3,
        }),
        gone: fc.uniqueArray(fc.constantFrom<string[]>(...NAMES), {
          maxLength: 3,
        }),
      }),
      async ({ keys, limit, broken, gone }) => {
        const { calls, readMany } = reader(new Set(broken));
        const read = batched(
          readMany,
          (found, key: string) => {
            if (gone.includes(key)) {
              throw new Error('gone');
            }
            return found.get(key);
          },
          { limit },
        );
        const settling = Promise.allSettled(keys.map((key) => read(key)));
        await vi.advanceTimersByTimeAsync(0);
        const settled = await settling;
        for (const [index, key] of keys.entries()) {
          // A call fails when its read failed, which holds for every key of that read, or when
          // its own lookup throws.
          const call = calls.find((keysOfCall) => keysOfCall.includes(key))!;
          const fails = call.some((other) => broken.includes(other)) || gone.includes(key);
          expect(settled[index]!.status, `${key}`).toBe(fails ? 'rejected' : 'fulfilled');
          if (!fails) {
            expect((settled[index] as PromiseFulfilledResult<string>).value).toBe(valueOf(key));
          }
        }
      },
    );
  });

  it('reads the key of a call at once on the server, one read for each call', async () => {
    await assertProperty(arbitraryKeys, async (keys) => {
      const { calls, readMany } = reader();
      const read = batched(readMany, (found, key: string) => found.get(key), { limit: 2 });
      vi.stubGlobal('document', undefined);
      try {
        const values = await Promise.all(keys.map((key) => read(key)));
        expect(values).toEqual(keys.map(valueOf));
        // The server renders rows one after another, so no call waits for another.
        expect(calls).toEqual(keys.map((key) => [key]));
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });
});
