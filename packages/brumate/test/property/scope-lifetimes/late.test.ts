// @vitest-environment happy-dom
/**
 * Components that wait at `await $memo(...)` in their script, in a block that the browser opens,
 * closes and fills with rows (SCP-02, SCP-03, SCP-06; async-data.md, "`await`").
 *
 * Rules of the model, from async-data.md:
 *
 * - A block that the browser opens holds its body until every memo of it settled. A switch back
 *   during the wait drops the held body, unless the block opens again before the last memo
 *   settles, which does not load again. A dropped body goes when its last memo settles.
 * - A row that the browser adds shows when its memo settles. A row that goes while it waits goes
 *   at once. A block that closes drops its held rows at once.
 * - A memo that settles for a body that went writes nothing.
 *
 * Checks after each step: the components in the page equal the model, the tables of the runtime
 * hold keys of live scopes, a waiter exists for each present component whose memo is pending, no
 * `down` entry has no `up` before it, and the number of scopes depends on the number of present
 * components only. At the end every `up` has its `down`, and only the scope of the page is left.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { parseId } from '../../../src/runtime/shared.ts';
import { idle } from '../support/idle.ts';
import { assertProperty } from '../support/run.ts';
import { check, click, errors, gate, longTest, open, pause } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import {
  lateFiles,
  log,
  pageRuns,
  prepareFiles,
  releaseFiles,
  resetGlobals,
} from './async-pages.ts';
import type * as ClientState from '../../../src/runtime/client/state.ts';

type State = typeof ClientState;

interface Load {
  id: number;
  ordinal: number;
  settled: boolean;
}

interface Late {
  n: number;
  /** The server rendered it. */
  server: boolean;
  /** `attempt` is part of the body of a block that opened, `row` is a row that the browser added. */
  owner: 'attempt' | 'row';
  load: Load | undefined;
  shown: boolean;
}

type Operation =
  | { kind: 'toggle' }
  | { kind: 'push' }
  | { kind: 'dropFirst' }
  | { kind: 'dropLast' }
  | { kind: 'settle'; pick: number };

interface Scenario {
  startShow: boolean;
  startRows: number[];
  operations: Operation[];
}

class Model {
  show: boolean;
  rows: number[];
  next = 100;
  /** The components that exist, shown or held: `top` first, then one for each row that has one. */
  present: Late[] = [];
  /** The body of a block that opened and still waits. It is dropped when the block closed. */
  attempt: { members: Late[]; dropped: boolean } | undefined;
  loads: Load[] = [];
  private counts = new Map<number, number>();

  constructor(scenario: Scenario) {
    this.show = scenario.startShow;
    this.rows = [...scenario.startRows];
    if (this.show) {
      for (const n of this.numbers()) {
        this.present.push({ n, server: true, owner: 'attempt', load: undefined, shown: true });
      }
    }
  }

  private numbers(): number[] {
    return [1, ...this.rows.map((row) => row + 10)];
  }

  private make(n: number, owner: Late['owner']): Late {
    const id = n * 100;
    const ordinal = this.counts.get(id) ?? 0;
    this.counts.set(id, ordinal + 1);
    const load: Load = { id, ordinal, settled: false };
    this.loads.push(load);
    return { n, server: false, owner, load, shown: false };
  }

  /** The values of the components in the page, in the order of the markup. */
  tokens(): string[] {
    const tokens: string[] = [];
    for (const late of this.present) {
      if (late.shown) {
        tokens.push(`v${late.n * 100}`);
      }
    }
    return tokens;
  }

  /** The components whose memo is pending. */
  waiting(): Late[] {
    return this.present.filter((late) => late.load !== undefined && !late.load.settled);
  }

  pendingLoads(): Load[] {
    return this.loads.filter((load) => !load.settled);
  }

  canRun(operation: Operation): boolean {
    if (operation.kind === 'settle') {
      return this.pendingLoads().length > 0;
    }
    if (operation.kind === 'toggle') {
      return true;
    }
    // Rows change while a body waits are left out: the page decides what they do.
    return this.attempt === undefined;
  }

  /** The key of the shape of the page: the scopes are a function of it. */
  shape(): string {
    let server = 0;
    let browser = 0;
    for (const late of this.present) {
      if (late.server) {
        server++;
      } else {
        browser++;
      }
    }
    return `${server}|${browser}`;
  }

  apply(operation: Operation): void {
    switch (operation.kind) {
      case 'toggle': {
        if (this.show) {
          this.show = false;
          // What shows goes with the block, and so do held rows. The body that still waits stays,
          // dropped, until its last memo settles.
          this.present = this.attempt ? this.attempt.members : [];
          if (this.attempt) {
            this.attempt.dropped = true;
          }
        } else {
          this.show = true;
          if (this.attempt) {
            this.attempt.dropped = false;
          } else {
            const members = this.numbers().map((n) => this.make(n, 'attempt'));
            this.present = members;
            this.attempt = { members, dropped: false };
          }
        }
        return;
      }
      case 'push': {
        const row = this.next++;
        this.rows.push(row);
        if (this.show) {
          this.present.push(this.make(row + 10, 'row'));
        }
        return;
      }
      case 'dropFirst':
      case 'dropLast': {
        if (this.rows.length === 0) {
          return;
        }
        const row = operation.kind === 'dropFirst' ? this.rows.shift()! : this.rows.pop()!;
        if (this.show) {
          const at = this.present.findIndex((late) => late.n === row + 10);
          this.present.splice(at, 1);
        }
        return;
      }
      default: {
        const pool = this.pendingLoads();
        const load = pool[operation.pick % pool.length]!;
        load.settled = true;
        const late = this.present.find((entry) => entry.load === load);
        if (!late) {
          return;
        }
        if (late.owner === 'row') {
          late.shown = true;
          return;
        }
        const attempt = this.attempt!;
        for (const member of attempt.members) {
          if (member.load !== undefined && !member.load.settled) {
            return;
          }
        }
        // The last memo of the body settled: the body shows, or goes when the block closed.
        this.attempt = undefined;
        if (attempt.dropped) {
          this.present = this.present.filter((entry) => !attempt.members.includes(entry));
        } else {
          for (const member of attempt.members) {
            member.shown = true;
          }
        }
      }
    }
  }
}

let prepared: Prepared;
let page: Opened | undefined;

beforeAll(() => {
  prepared = prepareFiles('late', lateFiles);
});

afterAll(() => {
  releaseFiles(prepared);
});

afterEach(() => {
  page?.stop();
  page = undefined;
  resetGlobals();
});

function visible(): string[] {
  const tokens: string[] = [];
  for (const element of document.querySelectorAll('.late')) {
    tokens.push(element.textContent!);
  }
  return tokens;
}

/** Waits until the page shows the tokens and has no work left, so nothing else can happen. */
async function settle(expected: string[]): Promise<void> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && visible().join() !== expected.join()) {
    // The steps run in order, and each waits for the page.
    // oxlint-disable-next-line no-await-in-loop
    await pause(1);
  }
  await idle();
}

function perform(model: Model, operation: Operation): void {
  switch (operation.kind) {
    case 'toggle': {
      click('.toggle');
      return;
    }
    case 'push': {
      click('.push');
      return;
    }
    case 'dropFirst': {
      click('.drop-first');
      return;
    }
    case 'dropLast': {
      click('.drop-last');
      return;
    }
    default: {
      const pool = model.pendingLoads();
      const load = pool[operation.pick % pool.length]!;
      const same = gate().loads.filter((entry) => entry.id === load.id);
      same[load.ordinal]!.done({ name: `v${load.id}` });
    }
  }
}

/** Counts `up` and `down` entries by component, and checks that no `down` comes first. */
function checkBalance(): Map<string, number> {
  const balance = new Map<string, number>();
  for (const entry of log()) {
    const [kind, n] = entry.split(':') as [string, string];
    const count = (balance.get(n) ?? 0) + (kind === 'up' ? 1 : -1);
    check(count >= 0, `${entry} has no up before it`);
    balance.set(n, count);
  }
  return balance;
}

function checkTables(state: State, model: Model, sizes: Map<string, number>): void {
  for (const [label, keys] of [
    ['loads', state.loads.keys()],
    ['loadingSlots', state.loadingSlots.values()],
    ['timers', state.timers.keys()],
    ['memoControllers', state.memoControllers.keys()],
  ] as const) {
    for (const key of keys) {
      const owner = parseId(key.slice(0, key.lastIndexOf(':')));
      check(state.scopes.has(owner), `${label} holds ${key}, and its scope is gone`);
    }
  }
  for (const scope of state.waiters.values()) {
    check(
      state.scopes.get(scope.id) === scope && !scope.gone,
      `a waiter of ${scope.id} outlives it`,
    );
  }
  expect(state.waiters.size, 'waiters').toBe(model.waiting().length);
  const key = model.shape();
  const known = sizes.get(key);
  expect(state.scopes.size, `scopes of ${key}`).toBe(known ?? state.scopes.size);
  sizes.set(key, state.scopes.size);
}

function arbitraryScenario(): fc.Arbitrary<Scenario> {
  const operation = fc.oneof(
    { weight: 4, arbitrary: fc.constant<Operation>({ kind: 'toggle' }) },
    { weight: 2, arbitrary: fc.constant<Operation>({ kind: 'push' }) },
    { weight: 1, arbitrary: fc.constant<Operation>({ kind: 'dropFirst' }) },
    { weight: 1, arbitrary: fc.constant<Operation>({ kind: 'dropLast' }) },
    {
      weight: 6,
      arbitrary: fc.nat(20).map((pick): Operation => ({ kind: 'settle', pick })),
    },
  );
  return fc.record({
    startShow: fc.boolean(),
    startRows: fc.uniqueArray(fc.integer({ min: 0, max: 4 }), { maxLength: 2 }),
    operations: fc.array(operation, { minLength: 1, maxLength: 14 }),
  });
}

async function run(scenario: Scenario): Promise<void> {
  resetGlobals();
  const model = new Model(scenario);
  page = await open(prepared, { startShow: scenario.startShow, startRows: scenario.startRows });
  const state = await import('../../../src/runtime/client/state.ts');
  const sizes = new Map<string, number>();
  await settle(model.tokens());
  expect(visible(), 'the first render').toEqual(model.tokens());
  async function step(operation: Operation): Promise<void> {
    perform(model, operation);
    model.apply(operation);
    await settle(model.tokens());
    expect(visible(), `after ${operation.kind}`).toEqual(model.tokens());
    expect(errors).toEqual([]);
    checkBalance();
    checkTables(state, model, sizes);
  }
  for (const operation of scenario.operations) {
    if (model.canRun(operation)) {
      // oxlint-disable-next-line no-await-in-loop -- Each step depends on the page after the one before.
      await step(operation);
    }
  }
  // Close the block, and settle what is left: late loads write nothing and leave nothing.
  if (model.show) {
    await step({ kind: 'toggle' });
  }
  while (model.pendingLoads().length > 0) {
    // oxlint-disable-next-line no-await-in-loop
    await step({ kind: 'settle', pick: 0 });
  }
  expect(visible()).toEqual([]);
  expect(state.scopes.size, 'only the scope of the page is left').toBe(1);
  expect(state.waiters.size).toBe(0);
  for (const [n, count] of checkBalance()) {
    expect(count, `up and down of ${n}`).toBe(0);
  }
}

describe('components that wait at await', { timeout: longTest }, () => {
  it('keeps the page and the tables of the runtime equal to the model', async () => {
    await assertProperty(arbitraryScenario(), run, { runs: pageRuns() });
  });
});

/** Opens the block with two components that wait, and settles the first one. */
async function settleFirst(closeBefore: boolean): Promise<void> {
  page = await open(prepared, { startShow: false, startRows: [1] });
  click('.toggle');
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && gate().loads.length < 2) {
    // oxlint-disable-next-line no-await-in-loop -- Waits for the handler code to load.
    await pause(1);
  }
  expect(gate().loads.map((load) => load.id)).toEqual([100, 1100]);
  if (closeBefore) {
    click('.toggle');
  }
  gate().loads[0]!.done({ name: 'v100' });
  await idle();
  expect(visible(), 'the body waits for the other memo').toEqual([]);
}

// Found: the `$client` callback of a component that waits at `await $memo(...)` runs when its own
// memo settles, while the body is still held, and also for a body that the block dropped.
// effects.md says the callback "runs after the markup of the component is in the page", and
// async-data.md says the effects and callbacks of a new body run after the swap. Fixed input: a
// block that opens with two awaiting components, the first memo settles. Expected: no entry.
// Found: `up:1`. Proposed fix node: await-callbacks-after-swap.
describe('the callbacks of a body that waits', { timeout: longTest }, () => {
  it('do not run before the body is in the page', async () => {
    await settleFirst(false);
    expect(log()).toEqual([]);
  });

  it('do not run for a body that the block dropped', async () => {
    await settleFirst(true);
    expect(log()).toEqual([]);
  });
});
