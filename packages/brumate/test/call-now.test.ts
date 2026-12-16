// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { handle } from '../src/runtime/client/handlers.ts';
import { call, callNow, track, whenSettled } from '../src/runtime/client/references.ts';
import { configure, modules } from '../src/runtime/client/state.ts';
import type { ClientModule } from '../src/runtime/client/state.ts';

// A setter of a bound prop runs at once when its code is loaded and no call waits before it.

it('runs a loaded setter again after a call whose code failed to load', async () => {
  const ran: unknown[] = [];
  const loaded = {
    id: 'Loaded',
    props: {},
    g: {},
    setter: (_scope: unknown, value: unknown) => ran.push(value),
  };
  modules.set('Loaded', loaded as unknown as ClientModule);
  configure({
    listen: () => {},
    load: (id) =>
      id === 'Loaded'
        ? Promise.resolve(loaded as unknown as ClientModule)
        : Promise.reject(new Error('chunk failed')),
  });
  expect(callNow('Loaded#setter', undefined, [1])).toBe(true);
  // A call waits for its code, so a setter does not jump ahead of it.
  const failing = call('Broken#fn', undefined, []);
  expect(callNow('Loaded#setter', undefined, [2])).toBe(false);
  await expect(failing).rejects.toThrow('chunk failed');
  // The failed call stopped waiting, so the next setter runs at once.
  expect(callNow('Loaded#setter', undefined, [3])).toBe(true);
  expect(ran).toEqual([1, 3]);
});

it('tells when the setters called so far have settled', async () => {
  // Nothing runs, so a caller acts at once.
  expect(whenSettled()).toBeUndefined();
  // A result that is not a promise is done already.
  track(1);
  expect(whenSettled()).toBeUndefined();
  let finish!: () => void;
  track(
    new Promise<void>((done) => {
      finish = done;
    }),
  );
  const waiting = whenSettled();
  expect(waiting).toBeInstanceOf(Promise);
  let settled = false;
  void waiting!.then(() => {
    settled = true;
  });
  await Promise.resolve();
  expect(settled).toBe(false);
  finish();
  await waiting;
  expect(whenSettled()).toBeUndefined();
});

it('leaves no unhandled rejection when a call fails to load behind a slow one', async () => {
  const slow = {
    id: 'Slow',
    props: {},
    g: {},
    fn: () => 1,
  };
  configure({
    listen: () => {},
    load: (id) =>
      id === 'Slow'
        ? new Promise((done) => setTimeout(() => done(slow as unknown as ClientModule), 8))
        : Promise.reject(new Error('chunk failed')),
  });
  const unhandled: unknown[] = [];
  const onUnhandled = (error: unknown) => {
    unhandled.push(error);
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    const first = call('Slow#fn', undefined, []);
    const second = call('Broken2#fn', undefined, []);
    // The caller of the second call still gets the rejection.
    await expect(first).resolves.toBe(1);
    await expect(second).rejects.toThrow('chunk failed');
    // Node reports unhandled rejections after the microtasks of a turn.
    await new Promise((done) => setTimeout(done, 20));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  expect(unhandled).toEqual([]);
});

it('leaves no unhandled rejection when a handler fails to load behind a slow one', async () => {
  const slow = {
    id: 'SlowH',
    props: {},
    g: {},
    h1: () => 1,
  };
  configure({
    listen: () => {},
    load: (id) =>
      id === 'SlowH'
        ? new Promise((done) => setTimeout(() => done(slow as unknown as ClientModule), 8))
        : Promise.reject(new Error('chunk failed')),
  });
  const unhandled: unknown[] = [];
  const onUnhandled = (error: unknown) => {
    unhandled.push(error);
  };
  process.on('unhandledRejection', onUnhandled);
  try {
    const button = document.createElement('button');
    const first = handle(button, 'SlowH#h1');
    const second = handle(button, 'BrokenH#h1');
    await expect(first).resolves.toBe(1);
    // A failed handler goes to the nearest `#try`, so the promise resolves.
    await expect(second).resolves.toBeUndefined();
    await new Promise((done) => setTimeout(done, 20));
  } finally {
    process.off('unhandledRejection', onUnhandled);
  }
  expect(unhandled).toEqual([]);
});
