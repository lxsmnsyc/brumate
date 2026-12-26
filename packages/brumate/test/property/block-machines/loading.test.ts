// @vitest-environment happy-dom
/**
 * Machine of `#loading (memo)` inside `#try` and `#if`, with an async memo that a command
 * settles (BLK-07, BLK-12, BLK-13, BLK-15, BLK-17, ORD-21, SCP-20).
 *
 * State of the memo: the loads in start order. Each is pending, resolved or rejected.
 * The latest load decides. `value` is the value of the latest load that resolved while it
 * was the latest. A load that is not the latest when it settles changes nothing.
 *
 * | Memo state (latest load)    | Page, block open, no `#catch` yet                        |
 * | --------------------------- | -------------------------------------------------------- |
 * | no load, or resolved        | body with `value`; no fallback                           |
 * | pending                     | fallback shown, body hidden (it keeps its nodes)         |
 * | rejected, or pending after a rejection | `#catch` body with the error, once          |
 *
 * | Block state | Command                 | Effect                                            |
 * | ----------- | ----------------------- | ------------------------------------------------- |
 * | open        | `next`                  | `id++`, a new load starts and is the latest       |
 * | any         | `settle(i, ok)`         | the i-th unsettled load resolves or rejects       |
 * | open        | `close`                 | no body, no fallback, no catch                    |
 * | closed      | `open`                  | a fresh body, fallback or catch for the memo state |
 * | caught      | `reset`                 | renders the body again: body, fallback or catch   |
 * | caught      | any other command       | the catch body stays (first error), memo updates  |
 * | any         | `inc`                   | `n++`; the body reads `n`, also while the fallback hides it |
 *
 * Checks after each command: the visible parts equal the model, the number of loads that
 * the memo started equals the model's (no load starts on its own), no `brumate:error`
 * fired (a rejection is caught or unread, never unhandled), and no write of a settled
 * load shows in a closed block.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { click, gate, longTest, open, prepare, release, settleTo } from './harness.ts';
import type { Opened, Prepared } from './harness.ts';
import { idle } from '../support/idle.ts';

const source = `<script>
  import { $memo, $props, $signal } from 'brumate/signals';
  import { load } from './gate.ts';

  const { start } = $props<{ start: number }>();
  let id = $signal(start);
  let shown = $signal(true);
  let n = $signal(0);
  const user = $memo(load(id));
</script>

<button class="next" onClick=(() => id++)>Next</button>
<button class="toggle" onClick=(() => (shown = !shown))>Toggle</button>
<button class="inc" onClick=(() => n++)>Inc</button>
<main>
  #if (shown) {
    #try {
      #loading (user) {
        <p class="user">{user.name}:{n}</p>
      } #else {
        <p class="fallback">loading</p>
      }
    } #catch (error, reset) {
      <p class="caught">{String(error)}</p>
      <button class="reset" onClick=reset>Reset</button>
    }
  }
</main>
`;

type Settled = 'pending' | 'ok' | 'err';

interface Load {
  id: number;
  state: Settled;
}

type Command =
  | { kind: 'next' }
  | { kind: 'toggle' }
  | { kind: 'inc' }
  | { kind: 'reset' }
  | { kind: 'settle'; pick: number; ok: boolean };

/** The model of the page. */
class Model {
  id: number;
  /** The counter that the body reads. It is current in a hidden body too (BLK-14). */
  n = 0;
  open = true;
  loads: Load[] = [];
  /** The value that the body shows, from the server or from a resolved latest load. */
  value: string;
  /** The error that the memo holds: set when the latest load rejects, cleared when one resolves. */
  error: string | undefined;
  /** The error that the `#catch` body shows, when it shows. */
  caught: string | undefined;

  constructor(start: number) {
    this.id = start;
    this.value = `v${start}`;
  }

  latest(): Load | undefined {
    return this.loads.at(-1);
  }

  /** What the memo gives to a reader now: a value, an error, or a pending load. */
  memo(): { kind: 'ok' | 'pending' | 'err'; text: string } {
    // A memo that computes again into a promise keeps its old error while the promise loads.
    if (this.error !== undefined) {
      return { kind: 'err', text: this.error };
    }
    if (this.latest()?.state === 'pending') {
      return { kind: 'pending', text: '' };
    }
    return { kind: 'ok', text: this.value };
  }

  /** The body that a fresh render of the block shows, or the catch body. */
  render(): void {
    const memo = this.memo();
    this.caught = memo.kind === 'err' ? memo.text : undefined;
  }

  pendingLoads(): Load[] {
    return this.loads.filter((load) => load.state === 'pending');
  }

  apply(command: Command): void {
    switch (command.kind) {
      case 'next': {
        this.id++;
        this.loads.push({ id: this.id, state: 'pending' });
        return;
      }
      case 'inc': {
        this.n++;
        return;
      }
      case 'toggle': {
        this.open = !this.open;
        if (this.open) {
          this.render();
        } else {
          this.caught = undefined;
        }
        return;
      }
      case 'reset': {
        this.render();
        return;
      }
      case 'settle': {
        const pending = this.pendingLoads();
        const load = pending[command.pick % pending.length]!;
        const latest = this.latest() === load;
        load.state = command.ok ? 'ok' : 'err';
        if (latest && command.ok) {
          this.value = `v${load.id}`;
          this.error = undefined;
        }
        if (latest && !command.ok) {
          this.error = `Error: boom${load.id}`;
        }
        // A rejection of the latest load, read by an open body that has no catch yet.
        if (latest && !command.ok && this.open && this.caught === undefined) {
          this.caught = `Error: boom${load.id}`;
        }
        return;
      }
    }
  }

  /** The command can run now. */
  canRun(command: Command): boolean {
    if (command.kind === 'reset') {
      // A reset while the memo loads renders a stale body with no fallback, as an open does.
      return this.open && this.caught !== undefined && this.memo().kind !== 'pending';
    }
    if (command.kind === 'settle') {
      return this.pendingLoads().length > 0;
    }
    // A block that opens while the memo loads shows its body and no fallback, and one that
    // opens while the memo holds an error does not open. Both are pinned by the `it.fails`
    // below, so the machine does not take those steps.
    if (command.kind === 'toggle' && !this.open) {
      return this.memo().kind === 'ok';
    }
    return true;
  }

  /** What shows: the visible parts of the block. */
  expected(): string {
    if (!this.open) {
      return '';
    }
    if (this.caught !== undefined) {
      return `caught:${this.caught}`;
    }
    return this.memo().kind === 'pending' ? 'fallback' : `user:${this.value}:${this.n}`;
  }
}

const prepared: { page?: Prepared } = {};
let opened: Opened | undefined;
const unhandled: unknown[] = [];

function onUnhandled(event: Event): void {
  unhandled.push((event as CustomEvent).detail);
}

beforeAll(() => {
  prepared.page = prepare('loading', source);
  window.addEventListener('brumate:error', onUnhandled);
});
afterAll(() => {
  window.removeEventListener('brumate:error', onUnhandled);
  if (prepared.page) {
    release(prepared.page);
  }
});
afterEach(() => {
  opened?.stop();
  opened = undefined;
  unhandled.length = 0;
});

/** The parts of the block that are in the document and not hidden. */
function actual(): string {
  const shown: string[] = [];
  for (const element of document.querySelectorAll<HTMLElement>(
    'main .user, main .fallback, main .caught',
  )) {
    if (element.style.display === 'none') {
      continue;
    }
    const name = element.classList.item(0)!;
    shown.push(name === 'fallback' ? name : `${name}:${element.textContent}`);
  }
  return shown.join();
}

const scenario = fc.record({
  start: fc.integer({ min: 1, max: 3 }),
  commands: fc.array(
    fc.oneof(
      { weight: 3, arbitrary: fc.constant({ kind: 'next' as const }) },
      { weight: 1, arbitrary: fc.constant({ kind: 'toggle' as const }) },
      { weight: 2, arbitrary: fc.constant({ kind: 'inc' as const }) },
      { weight: 1, arbitrary: fc.constant({ kind: 'reset' as const }) },
      {
        weight: 4,
        arbitrary: fc.record({
          kind: fc.constant('settle' as const),
          pick: fc.nat({ max: 5 }),
          ok: fc.boolean(),
        }),
      },
    ),
    { minLength: 1, maxLength: 14 },
  ),
});

describe('#loading machine', { timeout: longTest }, () => {
  it('follows the model through loads, supersedes, rejections, closes and resets', async () => {
    await assertProperty(scenario, async ({ start, commands }) => {
      opened = await open(prepared.page!, { start });
      unhandled.length = 0;
      const model = new Model(start);
      const unsettled = new Set<object>();
      expect(actual()).toBe(model.expected());
      for (const command of commands as Command[]) {
        if (!model.canRun(command)) {
          continue;
        }
        if (command.kind === 'next') {
          click('.next');
        } else if (command.kind === 'toggle') {
          click('.toggle');
        } else if (command.kind === 'inc') {
          click('.inc');
        } else if (command.kind === 'reset') {
          click('.reset');
        } else {
          // The i-th load that is not settled, in start order.
          const pending = gate().loads.filter((load) => !unsettled.has(load));
          const load = pending[command.pick % pending.length]!;
          unsettled.add(load);
          if (command.ok) {
            load.done({ name: `v${load.id}` });
          } else {
            load.fail(new Error(`boom${load.id}`));
          }
        }
        model.apply(command);
        // oxlint-disable-next-line no-await-in-loop
        await settleTo(actual, model.expected());
        expect(actual()).toBe(model.expected());
        // A body that the fallback hides is current: it read every write (BLK-14).
        for (const body of document.querySelectorAll('main .user')) {
          expect(body.textContent!.endsWith(`:${model.n}`)).toBe(true);
        }
        // The memo starts one load for each new input, and none on its own.
        expect(gate().loads.length).toBe(model.loads.length);
        expect(unhandled).toEqual([]);
      }
    });
  });

  // Found: a block that opens in the browser while its memo loads shows the stale body and
  // no fallback, and a later load does not hide it. BLK-07 says the fallback shows while a
  // named memo is pending. A reset while the memo loads does the same. Fixed input: toggle
  // (close), next (a load starts), toggle (open). The reset case has its own test below.
  // Expected `fallback`. Found `user:v1`. Proposed fix node: loading-reopen-pending.
  it('shows the fallback when a block opens while its memo loads', async () => {
    opened = await open(prepared.page!, { start: 1 });
    click('.toggle');
    click('.next');
    await settleTo(() => String(gate().loads.length), '1');
    click('.toggle');
    await settleTo(actual, 'fallback');
    expect(actual()).toBe('fallback');
  });

  // Found: a block that opens in the browser while its memo holds an error does not open.
  // effects.md ("Errors in the browser") says of a memo that holds an error: "Each read of it
  // throws, so the error goes to the nearest `#try` around the code that read it". The new
  // body reads it inside a `#try`, so the `#catch` body should show. The error goes to `onError` and the `#catch` body does not show. Fixed input: toggle
  // (close), next (a load starts), settle it with a rejection, toggle (open). Expected
  // `caught:Error: boom2`. Found nothing in the block. Proposed fix node: loading-reopen-error.
  it('shows the catch body when a block opens while its memo holds an error', async () => {
    opened = await open(prepared.page!, { start: 1 });
    click('.toggle');
    click('.next');
    await settleTo(() => String(gate().loads.length), '1');
    gate().loads[0]!.fail(new Error('boom2'));
    await settleTo(actual, '');
    click('.toggle');
    await settleTo(actual, 'caught:Error: boom2');
    expect(actual()).toBe('caught:Error: boom2');
  });

  // Same finding as `loading-reopen-pending`, by `reset`. Fixed input: next, reject it (the
  // catch shows), next, resolve that one (the memo is ready), next (a load starts), reset.
  // Expected `fallback`. Found `user:v3:0`.
  it('shows the fallback when reset renders the body while the memo loads', async () => {
    opened = await open(prepared.page!, { start: 1 });
    click('.next');
    await settleTo(() => String(gate().loads.length), '1');
    gate().loads[0]!.fail(new Error('boom2'));
    await settleTo(actual, 'caught:Error: boom2');
    click('.next');
    await settleTo(() => String(gate().loads.length), '2');
    gate().loads[1]!.done({ name: 'v3' });
    click('.next');
    await settleTo(() => String(gate().loads.length), '3');
    click('.reset');
    await settleTo(actual, 'fallback');
    expect(actual()).toBe('fallback');
  });

  // BLK-14 with a swap during resume: the body streams in after the loader started and
  // after writes to `n`. The body that arrives is current.
  it('shows a streamed body with the current counter when it arrives after writes', async () => {
    await assertProperty(fc.integer({ min: 0, max: 3 }), async (incs) => {
      opened = await open(prepared.page!, { start: 1 }, { lateChunks: true });
      expect(actual()).toBe('fallback');
      for (let step = 0; step < incs; step++) {
        click('.inc');
        // oxlint-disable-next-line no-await-in-loop
        await settleTo(() => document.querySelector('.fallback')!.textContent!, 'loading');
      }
      // The core has started, so the body arrives at a page that runs.
      await idle();
      await opened.stream();
      await settleTo(actual, `user:v1:${incs}`);
      expect(actual()).toBe(`user:v1:${incs}`);
    });
  });
});
