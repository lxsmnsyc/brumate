// A model test of ToastQueue: generated runs of add, close, pause, resume and ticks, with fake timers.
import * as fc from 'fast-check';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastQueue } from '../../src/toast.ts';
import { assertProperty } from './support/run.ts';

type Action =
  | { kind: 'add'; timeout: number | undefined }
  | { kind: 'close'; pick: number }
  | { kind: 'clear' }
  | { kind: 'pause' }
  | { kind: 'resume' }
  | { kind: 'tick'; ms: number };

const arbAction: fc.Arbitrary<Action> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('add' as const),
      timeout: fc.option(fc.integer({ min: 0, max: 15_000 }), { nil: undefined }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('close' as const), pick: fc.nat(30) }) },
  { weight: 1, arbitrary: fc.constant<Action>({ kind: 'clear' }) },
  { weight: 2, arbitrary: fc.constant<Action>({ kind: 'pause' }) },
  { weight: 1, arbitrary: fc.constant<Action>({ kind: 'resume' }) },
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('tick' as const),
      ms: fc.integer({ min: 1, max: 12_000 }),
    }),
  },
);

/** The least time that a toast with a timeout stays, in milliseconds. */
const MINIMUM = 5000;

interface Model {
  key: string;
  content: number;
  /** Time left of the timeout, or undefined without one. */
  left: number | undefined;
}

/**
 * The queue as a list and a few rules. The list holds the toasts that are open, newest first. A
 * toast with a timeout counts down while it shows (it is among the first `limit`) and the queue is
 * not paused. A pause stops it, and a resume goes on. The pause ends when the last toast closes.
 */
class Reference {
  open: Model[] = [];
  paused = false;
  readonly closed: string[] = [];

  constructor(private readonly limit: number) {}

  private running(index: number): boolean {
    return !this.paused && index < this.limit && this.open[index]!.left !== undefined;
  }

  close(key: string): void {
    const index = this.open.findIndex((entry) => entry.key === key);
    if (index === -1) {
      return;
    }
    this.open.splice(index, 1);
    this.closed.push(key);
    if (this.open.length === 0) {
      this.paused = false;
    }
  }

  tick(ms: number): void {
    let remaining = ms;
    for (;;) {
      // The time to the next timeout among the toasts that count down.
      let next = Infinity;
      for (const [index, entry] of this.open.entries()) {
        if (this.running(index)) {
          next = Math.min(next, entry.left!);
        }
      }
      const step = Math.min(next, remaining);
      const due: string[] = [];
      for (const [index, entry] of this.open.entries()) {
        if (this.running(index)) {
          entry.left = entry.left! - step;
          if (entry.left <= 0) {
            due.push(entry.key);
          }
        }
      }
      remaining -= step;
      for (const key of due) {
        this.close(key);
      }
      if (due.length === 0) {
        return;
      }
    }
  }
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Runs the actions on a queue and on the reference, and compares them after each one. */
function runModel(limit: number, actions: Action[]): void {
  vi.clearAllTimers();
  const queue = new ToastQueue<number>('model', limit);
  const model = new Reference(limit);
  // Every key that the queue gave, and the keys its onClose reported.
  const keys: string[] = [];
  const reported: string[] = [];
  let serial = 0;

  function check(): void {
    const visible = queue.visibleToasts;
    // At most `limit` show, and they are the newest of the toasts that are open.
    expect(visible.length).toBeLessThanOrEqual(limit);
    const wanted: { key: string; content: number }[] = [];
    for (const { key, content } of model.open.slice(0, limit)) {
      wanted.push({ key, content });
    }
    expect(visible).toEqual(wanted);
    // A closed toast never shows again.
    for (const toast of visible) {
      expect(model.closed).not.toContain(toast.key);
    }
    // Each toast that closed reported it once, and no other did.
    expect(reported.toSorted()).toEqual(model.closed.toSorted());
  }

  for (const action of actions) {
    switch (action.kind) {
      case 'add': {
        const content = ++serial;
        const key = queue.add(content, {
          timeout: action.timeout,
          onClose: () => reported.push(key),
        });
        keys.push(key);
        model.open.unshift({
          key,
          content,
          left: action.timeout === undefined ? undefined : Math.max(action.timeout, MINIMUM),
        });
        check();
        break;
      }
      case 'close': {
        if (keys.length > 0) {
          const key = keys[action.pick % keys.length]!;
          queue.close(key);
          model.close(key);
        }
        break;
      }
      case 'clear': {
        // Closes every toast that is open, newest first.
        for (const entry of model.open.slice()) {
          queue.close(entry.key);
          model.close(entry.key);
        }
        break;
      }
      case 'pause':
        queue.pauseAll();
        model.paused = true;
        break;
      case 'resume':
        queue.resumeAll();
        model.paused = false;
        break;
      case 'tick':
        vi.advanceTimersByTime(action.ms);
        model.tick(action.ms);
        break;
    }
    check();
  }
}

describe('ToastQueue model', () => {
  it('shows the newest toasts up to the limit, never brings back a closed one, and closes by the clock', async () => {
    await expect(
      assertProperty(
        fc.record({
          limit: fc.integer({ min: 1, max: 4 }),
          actions: fc.array(arbAction, { maxLength: 30 }),
        }),
        ({ limit, actions }) => {
          runModel(limit, actions);
        },
      ),
    ).resolves.toBeUndefined();
  });

  it('goes on counting after the last toast closed during a pause', () => {
    const queue = new ToastQueue<string>('paused', 2);
    const first = queue.add('a', { timeout: 5000 });
    queue.pauseAll();
    queue.close(first);
    const second = queue.add('b', { timeout: 5000 });
    vi.advanceTimersByTime(5000);
    expect(queue.visibleToasts.map((toast) => toast.key)).not.toContain(second);
  });

  it('goes on counting after resumeAll', () => {
    const queue = new ToastQueue<string>('resumed', 2);
    queue.pauseAll();
    const key = queue.add('a', { timeout: 5000 });
    vi.advanceTimersByTime(10_000);
    expect(queue.visibleToasts.map((toast) => toast.key)).toEqual([key]);
    queue.resumeAll();
    vi.advanceTimersByTime(5000);
    expect(queue.visibleToasts).toEqual([]);
  });

  it('keeps a toast without a timeout open however long the clock runs', () => {
    const queue = new ToastQueue<string>('quiet', 2);
    const key = queue.add('stays');
    vi.advanceTimersByTime(10 * 60 * 60 * 1000);
    expect(queue.visibleToasts.map((toast) => toast.key)).toEqual([key]);
  });
});
