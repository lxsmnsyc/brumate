// @vitest-environment happy-dom
/* oxlint-disable vitest/no-conditional-expect -- A model test checks the page after the command that ran, so the checks follow the kind of command. */
/**
 * Guesses of `$optimistic` (STO-03, RES-10).
 *
 * Invariant: a guess shows until its source changes or until the last server call of the page
 * ends, whichever calls end first or last; then the value is the value of the source.
 * A guess made while no call is out stays until the source changes or a later call ends
 * (decisions.md, module signals). A write of the source to an equal value changes nothing.
 *
 * Model: the value of the source `source`, the value the page shows `shown`, whether it holds a
 * guess, and the list of calls that are out.
 *
 * | Command   | Effect                                                                    |
 * | --------- | ------------------------------------------------------------------------- |
 * | guess     | `shown = shown + 7`, a guess                                              |
 * | source(v) | `source = v`; a changed source drops the guess, `shown = v`               |
 * | begin     | a server call starts (`track`)                                            |
 * | end(k)    | the k-th call that is out ends; the last one puts the guess back          |
 * | leave     | the page is left (`leaveGuesses`): calls that are out no longer count     |
 *
 * The component page folds the value that a command writes to `n % 2`, so a write can make the
 * source memo compute again with the value it had, and the guess then stays.
 *
 * Checks after each command: `shown` equals the model, and with no call out and no guess the
 * page shows the source.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { click, longTest, open, prepare, release } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { store } from '../../../src/runtime/store.ts';

type Command =
  | { t: 'guess' }
  | { t: 'source'; value: number }
  | { t: 'begin' }
  | { t: 'end'; at: number }
  | { t: 'leave' };

const commands = fc.array(
  fc.oneof(
    fc.constant<Command>({ t: 'guess' }),
    fc.record({ t: fc.constant('source' as const), value: fc.integer({ min: 0, max: 3 }) }),
    fc.constant<Command>({ t: 'begin' }),
    fc.record({ t: fc.constant('end' as const), at: fc.nat(10) }),
    fc.constant<Command>({ t: 'leave' }),
  ),
  { minLength: 1, maxLength: 14 },
);

/** The model of one guess of one source. */
class Model {
  source = 0;
  shown = 0;
  guessed = false;
  out = 0;
  /** The number of pages left, so a call of an old page is told by its epoch. */
  epoch = 0;

  constructor(readonly fold: (value: number) => number) {}

  guess(): void {
    this.shown += 7;
    this.guessed = true;
  }

  write(value: number): void {
    const next = this.fold(value);
    if (next !== this.source) {
      this.source = next;
      this.shown = next;
      this.guessed = false;
    }
  }

  begin(): number {
    this.out++;
    return this.epoch;
  }

  leave(): void {
    this.out = 0;
    this.epoch++;
  }

  /** A call that began in `epoch` ends. A call of a page that was left counts for nothing. */
  end(epoch: number): void {
    if (epoch !== this.epoch) {
      return;
    }
    this.out--;
    if (this.out === 0 && this.guessed) {
      this.shown = this.source;
      this.guessed = false;
    }
  }
}

/**
 * Lets the work that a call end starts run: its promise callbacks, then the timer (0 ms) that
 * puts guesses back. It waits for tasks, not for a time.
 */
async function tick(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise<void>((done) => setTimeout(done, 0));
}

/** A call that a command ends, with the epoch of the page it began in. */
interface Call {
  done: () => void;
  epoch: number;
}

describe('guess of a module store', { timeout: longTest }, () => {
  it('stays until the source changes or the last call ends', async () => {
    await assertProperty(
      commands,
      async (list) => {
        vi.resetModules();
        const { optimisticStore, track, leaveGuesses } =
          await import('../../../src/runtime/client/guesses.ts');
        const source = store(0);
        const guessed = optimisticStore(source);
        const model = new Model((value) => value);
        const calls: Call[] = [];
        // A reader keeps the store following, as an importing component does.
        const off = guessed.subscribe(() => {});
        for (const command of list) {
          if (command.t === 'guess') {
            guessed.set!(guessed.get() + 7);
            model.guess();
          } else if (command.t === 'source') {
            source.set(command.value);
            model.write(command.value);
          } else if (command.t === 'begin') {
            let end!: () => void;
            void track(
              new Promise<void>((done) => {
                end = done;
              }),
            );
            calls.push({ done: end, epoch: model.begin() });
          } else if (command.t === 'leave') {
            leaveGuesses();
            model.leave();
          } else if (calls.length > 0) {
            const [call] = calls.splice(command.at % calls.length, 1);
            call!.done();
            model.end(call!.epoch);
          }
          // oxlint-disable-next-line no-await-in-loop
          await tick();
          expect(guessed.get()).toBe(model.shown);
        }
        for (const call of calls) {
          call.done();
        }
        await tick();
        off();
      },
      { runs: Number(process.env.FC_RUNS) > 0 ? Math.min(Number(process.env.FC_RUNS), 400) : 100 },
    );
  });
});

const source = `<script>
  import { $memo, $optimistic, $signal } from 'brumate/signals';

  let n = $signal(0);
  const all = $memo(n % 2);
  let shown = $optimistic(all);
</script>

<p class="shown">{shown}</p>
<p class="source">{all}</p>
<button class="src0" onClick=(() => (n = 0))>0</button>
<button class="src1" onClick=(() => (n = 1))>1</button>
<button class="src2" onClick=(() => (n = 2))>2</button>
<button class="src3" onClick=(() => (n = 3))>3</button>
<button class="guess" onClick=(() => (shown = shown + 7))>G</button>`;

const prepared: { page?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('guesses', source);
});
afterAll(() => release(prepared.page!));
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

function shownText(): string {
  return document.querySelector('.shown')!.textContent!;
}

describe('guess of a component', { timeout: longTest }, () => {
  it('stays until the source changes or the last call ends', async () => {
    await assertProperty(
      commands,
      async (list) => {
        opened = await open(prepared.page!, {});
        const { track, leaveGuesses } = await import('../../../src/runtime/client/guesses.ts');
        // The loader starts the page in the background.
        const client = await import('../../../src/runtime/client.ts');
        await vi.waitFor(() => expect(client.scopes.size).toBeGreaterThan(0), { timeout: 3000 });
        const model = new Model((value) => value % 2);
        const calls: Call[] = [];
        for (const command of list) {
          if (command.t === 'guess') {
            click('.guess');
            model.guess();
          } else if (command.t === 'source') {
            click(`.src${command.value}`);
            model.write(command.value);
          } else if (command.t === 'begin') {
            let end!: () => void;
            void track(
              new Promise<void>((done) => {
                end = done;
              }),
            );
            calls.push({ done: end, epoch: model.begin() });
          } else if (command.t === 'leave') {
            leaveGuesses();
            model.leave();
          } else if (calls.length > 0) {
            const [call] = calls.splice(command.at % calls.length, 1);
            call!.done();
            model.end(call!.epoch);
          }
          // oxlint-disable-next-line no-await-in-loop
          await tick();
          // oxlint-disable-next-line no-await-in-loop
          await vi.waitFor(() => {
            expect(shownText()).toBe(String(model.shown));
            expect(document.querySelector('.source')!.textContent).toBe(String(model.source));
          });
        }
        // The calls end and their timers run before the page goes, since the DOM is shared.
        for (const call of calls) {
          call.done();
        }
        await tick();
        opened.stop();
        opened = undefined;
      },
      { runs: Number(process.env.FC_RUNS) > 0 ? Math.min(Number(process.env.FC_RUNS), 60) : 25 },
    );
  });
});

const streamed = `<script>
  import { $memo, $optimistic } from 'brumate/signals';

  const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
  async function slow(): Promise<{ name: string }> {
    await sleep(15);
    return { name: 'S' };
  }
  const all = $memo(slow());
  let shown = $optimistic(all);
</script>

#loading {
  <p class="shown">{shown.name}</p>
} #else {
  <p class="fallback">loading</p>
}
<button class="guess" onClick=(() => (shown = { name: 'guess' }))>G</button>`;

describe('guess while its source streams (RES-10)', { timeout: longTest }, () => {
  it('stays when the value of the same source arrives, and goes back when the last call ends', async () => {
    const pageOf = prepare('guesses-streamed', streamed);
    try {
      await assertProperty(
        fc.record({
          commands: fc.array(
            fc.oneof(
              fc.constant<Command>({ t: 'guess' }),
              fc.constant<Command>({ t: 'begin' }),
              fc.record({ t: fc.constant('end' as const), at: fc.nat(10) }),
            ),
            { minLength: 0, maxLength: 8 },
          ),
          arrive: fc.nat(8),
        }),
        async ({ commands: list, arrive }) => {
          opened = await open(pageOf, {}, { lateChunks: true });
          const { track } = await import('../../../src/runtime/client/guesses.ts');
          const client = await import('../../../src/runtime/client.ts');
          await vi.waitFor(() => expect(client.scopes.size).toBeGreaterThan(0), { timeout: 3000 });
          // The model: before the value arrives the source loads, so the guess stays whatever
          // the calls do. After it, the page is the model of a guess with the source `S`.
          let arrived = false;
          let guessed = false;
          let out = 0;
          const calls: Array<() => void> = [];
          async function land(): Promise<void> {
            await opened!.stream();
            arrived = true;
            await vi.waitFor(() => expect(shownText()).toBe(guessed ? 'guess' : 'S'));
          }
          for (const [index, command] of list.entries()) {
            if (!arrived && index === arrive) {
              // oxlint-disable-next-line no-await-in-loop
              await land();
            }
            if (command.t === 'guess') {
              click('.guess');
              guessed = true;
            } else if (command.t === 'begin') {
              let end!: () => void;
              void track(
                new Promise<void>((done) => {
                  end = done;
                }),
              );
              calls.push(end);
              out++;
            } else if (command.t === 'end' && calls.length > 0) {
              const [done] = calls.splice(command.at % calls.length, 1);
              done!();
              out--;
              if (arrived && out === 0) {
                guessed = false;
              }
            }
            // oxlint-disable-next-line no-await-in-loop
            await tick();
            if (arrived) {
              // oxlint-disable-next-line no-await-in-loop
              await vi.waitFor(() => expect(shownText()).toBe(guessed ? 'guess' : 'S'));
            }
          }
          if (!arrived) {
            await land();
          }
          for (const done of calls) {
            done();
          }
          await tick();
          opened.stop();
          opened = undefined;
        },
        { runs: Number(process.env.FC_RUNS) > 0 ? Math.min(Number(process.env.FC_RUNS), 40) : 20 },
      );
    } finally {
      release(pageOf);
    }
  });
});
