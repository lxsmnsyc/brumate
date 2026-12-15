// oxlint-disable vitest/no-conditional-expect, vitest/valid-expect, no-await-in-loop -- A check applies only when the model says a result is kept, and expect takes the seed context as a message.
// SVC-03: the rate limiter never allows more than its limit in a window, for any request sequence.
// The oracle is website/docs/security.md and docs/decisions.md ("two counters per key", "the last
// window weighs by how much of it is still inside", "a refused request counts too"), not the code.
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertProperty } from '../support/run.ts';
import {
  RateLimitError,
  RequestEvent,
  configureRateLimit,
  rateLimit,
} from '../../../src/runtime/server.ts';
import type { RateLimitStore } from '../../../src/runtime/server.ts';
import { createMemoryStore, setRateLimitClock } from '../../../src/runtime/rate-limit.ts';

let now = 0;
let restore: () => number;

beforeEach(() => {
  now = 0;
  restore = setRateLimitClock(() => now);
  configureRateLimit({ proxies: [], enabled: undefined, store: undefined });
});

afterEach(() => {
  setRateLimitClock(restore);
  configureRateLimit({ proxies: [], enabled: undefined, store: undefined });
});

interface Hit {
  /** Time of the request in milliseconds. */
  time: number;
  key: string;
}

interface Setup {
  max: number;
  window: number;
  start: number;
  hits: Hit[];
}

const KEYS = ['a', 'b', 'c'];

/** A limit, a start time and requests in time order, for a few keys. */
function arbitrarySetup(keys = KEYS): fc.Arbitrary<Setup> {
  return fc
    .record({
      max: fc.integer({ min: 1, max: 6 }),
      window: fc.integer({ min: 1, max: 20 }).map((seconds) => seconds * 1000),
      start: fc.integer({ min: 0, max: 100_000 }),
      gaps: fc.array(
        fc.record({
          gap: fc.oneof(
            fc.constant(0),
            fc.integer({ min: 0, max: 600 }),
            fc.integer({ min: 0, max: 12_000 }),
          ),
          key: fc.constantFrom(...keys),
        }),
        { maxLength: 40 },
      ),
    })
    .map(({ max, window, start, gaps }) => {
      const hits: Hit[] = [];
      let time = start;
      for (const { gap, key } of gaps) {
        time += gap;
        hits.push({ time, key });
      }
      return { max, window, start, hits };
    });
}

function print(setup: Setup): string {
  return `max ${setup.max}, window ${setup.window}, hits ${setup.hits.map((item) => `${item.key}@${item.time}`).join(' ')}`;
}

/** Makes a request with a key and a target, and says whether the limit let it through. */
async function sendHit(
  setup: Pick<Setup, 'max' | 'window'>,
  key: string,
  extra: { route?: string; store?: RateLimitStore } = {},
): Promise<{ admitted: boolean; error?: RateLimitError; event: RequestEvent }> {
  const event = new RequestEvent(new Request('http://localhost/x'));
  if (extra.route !== undefined) {
    event.route = extra.route;
  }
  try {
    await rateLimit({
      max: setup.max,
      window: setup.window,
      event,
      key: () => key,
      store: extra.store,
    });
    return { admitted: true, event };
  } catch (error) {
    if (error instanceof RateLimitError) {
      return { admitted: false, error, event };
    }
    throw error;
  }
}

/** Runs the requests in order from a clean store and returns who was admitted. */
async function replay(setup: Setup): Promise<boolean[]> {
  restore = setRateLimitClock(() => now);
  const admitted: boolean[] = [];
  for (const { time, key } of setup.hits) {
    now = time;
    // oxlint-disable-next-line no-await-in-loop -- Requests come one after the other.
    admitted.push((await sendHit(setup, key)).admitted);
  }
  return admitted;
}

interface Late {
  max: number;
  window: number;
  delays: number[];
  jumpAt: number;
  gaps: number[];
}

const arbitraryLate: fc.Arbitrary<Late> = fc.record({
  max: fc.integer({ min: 1, max: 6 }),
  window: fc.integer({ min: 1, max: 20 }).map((seconds) => seconds * 1000),
  delays: fc.array(fc.integer({ min: 0, max: 5 }), { minLength: 2, maxLength: 16 }),
  // The clock steps over a window edge before the call at 1 + jumpAt % (n - 1) starts.
  jumpAt: fc.nat({ max: 100 }),
  gaps: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 16, maxLength: 16 }),
});

/** Sends calls one after another into a store that answers late, and counts the admitted ones. */
async function countLate(
  { max, window, delays, jumpAt, gaps }: Late,
  jump: boolean,
): Promise<number> {
  const memory = createMemoryStore(() => now);
  let calls = 0;
  // Each call of the store waits a few turns of the microtask queue, as one over the network does.
  const store: RateLimitStore = {
    increment: async (key, ttl) => {
      const turns = delays[calls++ % delays.length]!;
      for (let turn = 0; turn < turns; turn++) {
        await Promise.resolve();
      }
      return memory.increment(key, ttl);
    },
    get: async (key) => {
      await Promise.resolve();
      return memory.get(key);
    },
  };
  now = window - 1;
  const pending: ReturnType<typeof sendHit>[] = [];
  for (const [index] of delays.entries()) {
    if (jump && index === 1 + (jumpAt % (delays.length - 1))) {
      now = window;
    }
    pending.push(sendHit({ max, window }, 'a', { store }));
    for (let turn = 0; turn < gaps[index]!; turn++) {
      await Promise.resolve();
    }
  }
  const results = await Promise.all(pending);
  return results.filter((result) => result.admitted).length;
}

describe('rate limit properties', () => {
  it('admits at most max per key in each window, and at most 2 * max - 1 in any window-long span', async () => {
    // Window k is [k * window, (k + 1) * window). A span of one window touches two of them, and
    // the second window admits at most max - 1 when the first admitted anything, since the
    // weighted last count then needs room.
    await assertProperty(arbitrarySetup(), async (setup) => {
      const admitted = await replay(setup);
      for (const key of KEYS) {
        const times: number[] = [];
        for (const [index, { time, key: other }] of setup.hits.entries()) {
          if (other === key && admitted[index]) {
            times.push(time);
          }
        }
        const buckets = new Map<number, number>();
        for (const time of times) {
          const bucket = Math.floor(time / setup.window);
          buckets.set(bucket, (buckets.get(bucket) ?? 0) + 1);
        }
        for (const count of buckets.values()) {
          expect(count).toBeLessThanOrEqual(setup.max);
        }
        for (const from of times) {
          const inSpan = times.filter((time) => time >= from && time < from + setup.window);
          expect(inSpan.length).toBeLessThanOrEqual(2 * setup.max - 1);
        }
      }
    });
  });

  it('admits the first max requests of a window and refuses the rest, when nothing came before', async () => {
    await assertProperty(
      fc.record({
        max: fc.integer({ min: 1, max: 6 }),
        window: fc.integer({ min: 1, max: 20 }).map((seconds) => seconds * 1000),
        bucket: fc.integer({ min: 0, max: 50 }),
        offsets: fc.array(fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }), {
          minLength: 1,
          maxLength: 15,
        }),
      }),
      async ({ max, window, bucket, offsets }) => {
        restore = setRateLimitClock(() => now);
        const times = offsets
          .map((offset) => bucket * window + Math.floor(offset * window))
          .toSorted((left, right) => left - right);
        for (const [index, time] of times.entries()) {
          now = time;
          // oxlint-disable-next-line no-await-in-loop -- Requests come one after the other.
          const { admitted } = await sendHit({ max, window }, 'a');
          expect(admitted).toBe(index < max);
        }
      },
    );
  });

  it('matches the documented count: this window plus the last one weighed by what is still inside', async () => {
    // Model of decisions.md. Every request counts, refused or not. A request passes when
    // count(this window) + count(last window) * (1 - elapsed / window) <= max, which is written
    // with integers: current * window + previous * (window - elapsed) <= max * window.
    await assertProperty(arbitrarySetup(), async (setup) => {
      const actual = await replay(setup);
      const counts = new Map<string, number>();
      const expected: boolean[] = [];
      for (const { time, key } of setup.hits) {
        const bucket = Math.floor(time / setup.window);
        const elapsed = time - bucket * setup.window;
        const slot = `${key} ${bucket}`;
        const current = (counts.get(slot) ?? 0) + 1;
        counts.set(slot, current);
        const previous = counts.get(`${key} ${bucket - 1}`) ?? 0;
        expected.push(
          current * setup.window + previous * (setup.window - elapsed) <= setup.max * setup.window,
        );
      }
      expect(actual, print(setup)).toEqual(expected);
    });
  });

  it('refuses a burst at the edge of a window: max calls at the end, then any call at the start of the next', async () => {
    await assertProperty(
      fc.record({
        max: fc.integer({ min: 1, max: 6 }),
        window: fc.integer({ min: 1, max: 20 }).map((seconds) => seconds * 1000),
        bucket: fc.integer({ min: 0, max: 50 }),
        late: fc.double({ min: 0, max: 1, maxExcluded: true, noNaN: true }),
      }),
      async ({ max, window, bucket, late }) => {
        restore = setRateLimitClock(() => now);
        now = bucket * window + Math.floor(late * window);
        for (let call = 0; call < max; call++) {
          // oxlint-disable-next-line no-await-in-loop -- Requests come one after the other.
          expect((await sendHit({ max, window }, 'a')).admitted).toBe(true);
        }
        now = (bucket + 1) * window;
        expect((await sendHit({ max, window }, 'a')).admitted).toBe(false);
      },
    );
  });

  it('tells the seconds to wait: a refused caller that waits that long gets through, one that waits less does not', async () => {
    await assertProperty(arbitrarySetup(['a']), async (setup) => {
      const admitted = await replay(setup);
      const refusedAt = admitted.lastIndexOf(false);
      if (refusedAt < 0) {
        return;
      }
      // Rerun to the refused request, and read what it was told.
      restore = setRateLimitClock(() => now);
      let told = 0;
      let header: string | null = null;
      for (const { time, key } of setup.hits.slice(0, refusedAt + 1)) {
        now = time;
        // oxlint-disable-next-line no-await-in-loop -- Requests come one after the other.
        const result = await sendHit(setup, key);
        told = result.error?.retryAfter ?? 0;
        header = result.event.headers.get('retry-after');
      }
      const refusedTime = setup.hits[refusedAt]!.time;
      expect(Number.isInteger(told) && told >= 1, print(setup)).toBe(true);
      expect(header).toBe(String(told));
      // The caller waits and sends nothing in between, in one run that waits the full time ...
      now = refusedTime + told * 1000;
      expect((await sendHit(setup, 'a')).admitted, `waits ${told} s: ${print(setup)}`).toBe(true);
      // ... and in a rerun that waits one second less.
      if (told > 1) {
        restore = setRateLimitClock(() => now);
        for (const { time, key } of setup.hits.slice(0, refusedAt + 1)) {
          now = time;
          // oxlint-disable-next-line no-await-in-loop -- Requests come one after the other.
          await sendHit(setup, key);
        }
        now = refusedTime + (told - 1) * 1000;
        expect((await sendHit(setup, 'a')).admitted, `waits ${told - 1} s: ${print(setup)}`).toBe(
          false,
        );
      }
    });
  });

  it('counts each key and each target on its own', async () => {
    // The answers for key a do not change when other keys and other targets send requests too.
    await assertProperty(arbitrarySetup(), async (setup) => {
      const mixed = await replay(setup);
      const alone: Setup = { ...setup, hits: setup.hits.filter(({ key }) => key === 'a') };
      const aloneAdmitted = await replay(alone);
      const fromMixed: boolean[] = [];
      for (const [index, { key }] of setup.hits.entries()) {
        if (key === 'a') {
          fromMixed.push(mixed[index]!);
        }
      }
      expect(fromMixed, print(setup)).toEqual(aloneAdmitted);
      // Another target with the same key has its own count.
      restore = setRateLimitClock(() => now);
      now = setup.start;
      for (let call = 0; call < setup.max; call++) {
        // oxlint-disable-next-line no-await-in-loop -- Requests come one after the other.
        await sendHit(setup, 'a', { route: '/one' });
      }
      expect((await sendHit(setup, 'a', { route: '/two' })).admitted).toBe(true);
      expect((await sendHit(setup, 'a', { route: '/one' })).admitted).toBe(false);
    });
  });

  it('admits exactly max of the calls that arrive together, with a store that answers late', async () => {
    await assertProperty(arbitraryLate, async (late) => {
      const admitted = await countLate(late, false);
      expect(admitted).toBe(Math.min(late.delays.length, late.max));
    });
  });

  // Proposed fix node `rate-limit-edge-race`. Remove `.fails` when it lands.
  it.fails('admits at most 2 * max - 1 in a span of one window, also when the store answers late across a window edge', async () => {
    // Seed 20261209, shrunk input: {"max":1,"window":1000,"delays":[4,0],"jumpAt":0,"gaps":[2,0,...]}. The first
    // call is in the last millisecond of a window and its count lands late. The second call is in
    // the next window, reads the last window as empty and passes. Two calls in 1 ms, max 1.
    await assertProperty(arbitraryLate, async (late) => {
      const admitted = await countLate(late, true);
      expect(admitted).toBeLessThanOrEqual(Math.max(1, 2 * late.max - 1));
    });
  });
});
