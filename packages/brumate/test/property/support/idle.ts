/** How long `idle` waits before it fails. */
const defaultLimit = 10_000;

/** What the wait is at, for the error of the deadline. */
interface Progress {
  pending: string;
  expired: boolean;
}

function turn(): Promise<void> {
  return new Promise((done) => setTimeout(done, 0));
}

/** Waits for the core of the page that `watchCore` saw last. */
let lastCore: (() => Promise<void>) | undefined;

/**
 * Call it after `start` of a page, and `waitForLastCore` before the next page goes into the
 * document. A loader that is stopped before its core started still starts it, and the next
 * page of a test has a runtime of its own, so the old core takes the state records of that
 * page.
 */
export async function watchCore(): Promise<void> {
  // The module of the loader that just started, since each page resets them.
  const { importCore } = await import('../../../src/runtime/boot.ts');
  lastCore = async () => {
    await importCore();
    // The loader starts the core in the microtasks after the import. One turn covers that
    // for a page without `b-offset`, `b-roots` or a `serial` entry.
    await turn();
  };
}

/** Waits until the core of the page that `watchCore` saw last has started. */
export async function waitForLastCore(limit: number = defaultLimit): Promise<void> {
  await runWithin(limit, async (progress) => {
    progress.pending = 'the start of the core of the last page';
    await lastCore?.();
  });
}

/**
 * Waits until the loader has started the core, which sets the options of the page. An event
 * waits for that, and nothing else is pending before it.
 */
async function waitForCore(progress: Progress): Promise<void> {
  const state = await import('../../../src/runtime/client/state.ts');
  progress.pending = 'the start of the core';
  while (state.options === undefined && !progress.expired) {
    // oxlint-disable-next-line no-await-in-loop -- Waits for the loader.
    await turn();
  }
}

/** Waits for the core, then for the start of the handler of the last event. */
async function drainStarts(progress: Progress): Promise<void> {
  await waitForCore(progress);
  const handlers = await import('../../../src/runtime/client/handlers.ts');
  progress.pending = 'the start of the last handler';
  await handlers.lastHandler;
}

/** Waits for each part of the work in turn, until a pass finds no new work. */
async function drain(progress: Progress): Promise<void> {
  // The modules of the page that is open now, since each page resets them.
  const state = await import('../../../src/runtime/client/state.ts');
  const { codeReady } = await import('../../../src/runtime/client/code.ts');
  const handlers = await import('../../../src/runtime/client/handlers.ts');
  const { updated } = await import('../../../src/runtime/client/updates.ts');
  await waitForCore(progress);
  while (!progress.expired) {
    const handler = handlers.lastHandler;
    const loads = state.loading.size;
    // A turn runs the microtasks, and the records of the mutation observer.
    // oxlint-disable-next-line no-await-in-loop -- Each pass waits for the work of the one before.
    await turn();
    progress.pending = `a code load, of ${[...state.loading.keys()].join(', ')}`;
    // oxlint-disable-next-line no-await-in-loop
    await Promise.allSettled(state.loading.values());
    progress.pending = 'the code of the components on the page';
    // oxlint-disable-next-line no-await-in-loop
    await codeReady();
    progress.pending = 'the start of the last handler';
    // oxlint-disable-next-line no-await-in-loop
    const started = (await handlers.lastHandler) as { value?: unknown } | undefined;
    // What the handler returned, which is a promise for an async one. The core reports its
    // rejection.
    progress.pending = 'the promise of the last handler';
    // oxlint-disable-next-line no-await-in-loop
    await Promise.allSettled([started?.value]);
    progress.pending = 'the updates that wait for code';
    // oxlint-disable-next-line no-await-in-loop
    await updated();
    // oxlint-disable-next-line no-await-in-loop
    await turn();
    // Work that the pass started, such as a new handler or load, needs another pass.
    progress.pending = 'new work in each pass';
    if (handlers.lastHandler === handler && state.loading.size === loads && !codeReady()) {
      return;
    }
  }
}

/** Runs a wait and fails it after `limit` ms, with the part that is still pending. */
async function runWithin(
  limit: number,
  work: (progress: Progress) => Promise<void>,
): Promise<void> {
  const progress: Progress = { pending: 'the modules of the runtime', expired: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, fail) => {
    timer = setTimeout(() => {
      progress.expired = true;
      fail(new Error(`The page still has work after ${limit} ms: ${progress.pending}`));
    }, limit);
  });
  try {
    await Promise.race([work(progress), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Waits until the client runtime of the open page has no work left: the core has
 * started, the component code has loaded, the handlers of the events so far have
 * started, what the last one returned has settled, and the updates that wait for
 * code are done. Use it after a click and before a check that nothing else
 * happened.
 *
 * It does not wait for the promise of an async handler that another event
 * followed before this call. One event runs two handlers when an element is
 * inside another, and only the last one is waited for. It does not wait for a
 * timer or an animation frame of the page, or for a promise that no handler
 * returns, such as a gated load of a memo. It fails after `limit` ms, also when
 * the last handler waits for a gate.
 */
export async function idle(limit: number = defaultLimit): Promise<void> {
  await runWithin(limit, drain);
}

/**
 * Waits until the core has started and the handlers of the events so far have started. It
 * does not wait for what a handler returns, so use it where a handler waits for a gate and
 * the check is about the page before the gate opens.
 */
export async function waitForHandlers(limit: number = defaultLimit): Promise<void> {
  await runWithin(limit, drainStarts);
}
