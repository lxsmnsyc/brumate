// @vitest-environment happy-dom
/**
 * Leaves with a memo that loads, an async effect and a `$resolve` wait, in rows of a block that
 * closes and opens (SCP-02, SCP-03, SCP-06, ORD-11, effects.md "Async effects", async-data.md
 * "`$resolve`"). The model knows leaves, loads, runs and waits, and nothing of scopes.
 *
 * Rules of the model:
 *
 * - A leaf that the server rendered has the value of its first load and no pending load. A leaf
 *   that the browser renders starts a load and shows the fallback until it settles.
 * - A `bump` starts a load. Only the latest load of a live leaf is written. The fallback shows
 *   while the latest load is pending, because the header of `#loading` names the memo.
 * - A leaf that closes writes nothing more: loads that settle later change nothing.
 * - `$resolve` resolves with the value of the latest load once it settles, at once when none is
 *   pending, and rejects with an `AbortError` when the leaf leaves.
 * - Async effect, per leaf: one run at a time. A `tick` while a run is pending queues one run.
 *   A run that settles after its leaf left, or after a tick, runs its cleanup at once. A leaf that
 *   leaves runs the cleanup of a settled run, and does not wait for a pending one.
 *
 * Checks after each step: the visible parts equal the model, the new log entries equal the
 * model's (as a multiset), no error reached `onError`, and the tables of the runtime hold keys of
 * live scopes only: `loadingSlots` has a key for each pending leaf, `loads` one for each live
 * leaf that loaded in the browser, `timers` and `memoControllers` none, and every waiter has a
 * live owner.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { parseId } from '../../../src/runtime/shared.ts';
import { assertProperty } from '../support/run.ts';
import { check, click, errors, gate, longTest, open, pause } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import {
  bodyFiles,
  holds,
  log,
  pageRuns,
  prepareFiles,
  releaseFiles,
  resetGlobals,
} from './async-pages.ts';
import type * as ClientState from '../../../src/runtime/client/state.ts';
import { waitForHandlers } from '../support/idle.ts';

type State = typeof ClientState;

interface Load {
  id: number;
  ordinal: number;
  leaf: Leaf;
  settled: boolean;
  /** The first load of a leaf that the browser renders: the render waits for it. */
  first: boolean;
}

interface Run {
  name: string;
  ordinal: number;
  leaf: Leaf;
  settled: boolean;
}

interface Leaf {
  name: string;
  num: number;
  alive: boolean;
  /** The browser rendered the leaf. */
  browser: boolean;
  bump: number;
  value: string | undefined;
  loadedInBrowser: boolean;
  loads: Load[];
  phase: 'none' | 'active' | 'pending';
  queued: boolean;
  waits: number;
}

type Operation =
  | { kind: 'toggle' }
  | { kind: 'push' }
  | { kind: 'dropFirst' }
  | { kind: 'dropLast' }
  | { kind: 'tick'; pick: number }
  | { kind: 'bump'; pick: number }
  | { kind: 'wait'; pick: number }
  | { kind: 'settle'; pick: number; ok: boolean }
  | { kind: 'release'; pick: number };

interface Scenario {
  startShow: boolean;
  startRows: number[];
  operations: Operation[];
}

class Model {
  show: boolean;
  rows: number[];
  next = 100;
  /** The leaves in the markup, when the block is open. */
  leaves: Leaf[] = [];
  loads: Load[] = [];
  runs: Run[] = [];
  private loadCounts = new Map<number, number>();
  private runCounts = new Map<string, number>();

  constructor(scenario: Scenario) {
    this.show = scenario.startShow;
    this.rows = [...scenario.startRows];
    if (this.show) {
      this.open(true);
    }
  }

  private make(name: string, num: number, server: boolean): Leaf {
    const leaf: Leaf = {
      name,
      num,
      alive: true,
      browser: !server,
      bump: 0,
      value: server ? `v${num * 100}` : undefined,
      loadedInBrowser: false,
      loads: [],
      phase: 'none',
      queued: false,
      waits: 0,
    };
    if (!server) {
      this.startLoad(leaf);
    }
    return leaf;
  }

  private startLoad(leaf: Leaf): void {
    const id = leaf.num * 100 + leaf.bump;
    const ordinal = this.loadCounts.get(id) ?? 0;
    this.loadCounts.set(id, ordinal + 1);
    const load: Load = {
      id,
      ordinal,
      leaf,
      settled: false,
      first: leaf.browser && leaf.loads.length === 0,
    };
    leaf.loads.push(load);
    leaf.loadedInBrowser = true;
    this.loads.push(load);
  }

  private startRun(leaf: Leaf): void {
    const ordinal = this.runCounts.get(leaf.name) ?? 0;
    this.runCounts.set(leaf.name, ordinal + 1);
    this.runs.push({ name: leaf.name, ordinal, leaf, settled: false });
    leaf.phase = 'pending';
  }

  private open(server: boolean): void {
    this.leaves = [this.make('top', 1, server)];
    for (const row of this.rows) {
      this.leaves.push(this.make(`row${row}`, row + 10, server));
    }
  }

  /** The leaf has a load that is not settled and is its latest one. */
  pending(leaf: Leaf): boolean {
    const latest = leaf.loads.at(-1);
    return latest !== undefined && !latest.settled;
  }

  /** The visible parts of the page, in order. */
  tokens(): string[] {
    const tokens: string[] = [];
    for (const leaf of this.leaves) {
      tokens.push(`leaf:${leaf.name}`, this.pending(leaf) ? 'wait' : `mine:${leaf.value}`);
    }
    return tokens;
  }

  private close(leaf: Leaf, entries: string[]): void {
    leaf.alive = false;
    if (leaf.phase === 'active') {
      entries.push(`effect-down:${leaf.name}`);
    }
    for (let wait = 0; wait < leaf.waits; wait++) {
      entries.push(`rejected:${leaf.name}:AbortError`);
    }
    leaf.waits = 0;
  }

  pendingLoads(): Load[] {
    return this.loads.filter((load) => !load.settled);
  }

  pendingRuns(): Run[] {
    return this.runs.filter((entry) => !entry.settled);
  }

  canRun(operation: Operation): boolean {
    switch (operation.kind) {
      case 'tick':
      case 'wait': {
        return this.leaves.length > 0;
      }
      case 'bump': {
        // A leaf follows its first load, not its latest, while that load is pending (see the
        // `it.fails` tests below), so no newer load starts before it settles.
        const leaf = this.leaves[operation.pick % Math.max(1, this.leaves.length)];
        return leaf !== undefined && !(leaf.loads[0]?.first && !leaf.loads[0].settled);
      }
      case 'settle': {
        return this.pendingLoads().length > 0;
      }
      case 'release': {
        return this.pendingRuns().length > 0;
      }
      default: {
        return true;
      }
    }
  }

  /** Moves the model. It returns the log entries that the page must add. */
  apply(operation: Operation): string[] {
    const entries: string[] = [];
    switch (operation.kind) {
      case 'toggle': {
        if (this.show) {
          for (const leaf of this.leaves) {
            this.close(leaf, entries);
          }
          this.leaves = [];
        } else {
          this.open(false);
        }
        this.show = !this.show;
        break;
      }
      case 'push': {
        const row = this.next++;
        this.rows.push(row);
        if (this.show) {
          this.leaves.push(this.make(`row${row}`, row + 10, false));
        }
        break;
      }
      case 'dropFirst':
      case 'dropLast': {
        if (this.rows.length === 0) {
          break;
        }
        const row = operation.kind === 'dropFirst' ? this.rows.shift()! : this.rows.pop()!;
        if (this.show) {
          const at = this.leaves.findIndex((leaf) => leaf.name === `row${row}`);
          this.close(this.leaves[at]!, entries);
          this.leaves.splice(at, 1);
        }
        break;
      }
      case 'tick': {
        const leaf = this.leaves[operation.pick % this.leaves.length]!;
        if (leaf.phase === 'pending') {
          leaf.queued = true;
        } else {
          if (leaf.phase === 'active') {
            entries.push(`effect-down:${leaf.name}`);
          }
          entries.push(`effect-up:${leaf.name}`);
          this.startRun(leaf);
        }
        break;
      }
      case 'bump': {
        const leaf = this.leaves[operation.pick % this.leaves.length]!;
        leaf.bump++;
        this.startLoad(leaf);
        break;
      }
      case 'wait': {
        const leaf = this.leaves[operation.pick % this.leaves.length]!;
        if (this.pending(leaf)) {
          leaf.waits++;
        } else {
          entries.push(`resolved:${leaf.name}:${leaf.value}`);
        }
        break;
      }
      case 'settle': {
        const pool = this.pendingLoads();
        const load = pool[operation.pick % pool.length]!;
        load.settled = true;
        const leaf = load.leaf;
        if (leaf.alive && leaf.loads.at(-1) === load) {
          leaf.value = `v${load.id}`;
          for (let wait = 0; wait < leaf.waits; wait++) {
            entries.push(`resolved:${leaf.name}:${leaf.value}`);
          }
          leaf.waits = 0;
        }
        break;
      }
      default: {
        const pool = this.pendingRuns();
        const held = pool[operation.pick % pool.length]!;
        held.settled = true;
        const leaf = held.leaf;
        if (!leaf.alive) {
          entries.push(`effect-down:${leaf.name}`);
        } else if (leaf.queued) {
          leaf.queued = false;
          entries.push(`effect-down:${leaf.name}`, `effect-up:${leaf.name}`);
          this.startRun(leaf);
        } else {
          leaf.phase = 'active';
        }
      }
    }
    return entries.toSorted();
  }
}

function arbitraryOperation(): fc.Arbitrary<Operation> {
  const pick = fc.nat(3);
  return fc.oneof(
    { weight: 3, arbitrary: fc.constant<Operation>({ kind: 'toggle' }) },
    { weight: 3, arbitrary: fc.constant<Operation>({ kind: 'push' }) },
    { weight: 1, arbitrary: fc.constant<Operation>({ kind: 'dropFirst' }) },
    { weight: 1, arbitrary: fc.constant<Operation>({ kind: 'dropLast' }) },
    { weight: 3, arbitrary: pick.map((value): Operation => ({ kind: 'tick', pick: value })) },
    { weight: 5, arbitrary: pick.map((value): Operation => ({ kind: 'bump', pick: value })) },
    { weight: 2, arbitrary: pick.map((value): Operation => ({ kind: 'wait', pick: value })) },
    {
      weight: 5,
      arbitrary: fc
        .record({ pick, ok: fc.boolean() })
        .map(({ pick: value, ok }): Operation => ({ kind: 'settle', pick: value, ok })),
    },
    { weight: 4, arbitrary: pick.map((value): Operation => ({ kind: 'release', pick: value })) },
  );
}

function arbitraryScenario(): fc.Arbitrary<Scenario> {
  return fc.record({
    startShow: fc.boolean(),
    startRows: fc.uniqueArray(fc.integer({ min: 0, max: 4 }), { maxLength: 2 }),
    operations: fc.array(arbitraryOperation(), { minLength: 1, maxLength: 14 }),
  });
}

let prepared: Prepared;
let page: Opened | undefined;

beforeAll(() => {
  prepared = prepareFiles('body', bodyFiles);
});

afterAll(() => {
  releaseFiles(prepared);
});

afterEach(() => {
  page?.stop();
  page = undefined;
  resetGlobals();
});

/** The visible parts of the page, in the order of the document. */
function visible(): string[] {
  const tokens: string[] = [];
  for (const element of document.querySelectorAll<HTMLElement>('.leaf, .mine, .wait-text')) {
    if (element.style.display === 'none') {
      continue;
    }
    if (element.classList.contains('leaf')) {
      tokens.push(`leaf:${element.textContent}`);
    } else if (element.classList.contains('mine')) {
      tokens.push(`mine:${element.textContent}`);
    } else {
      tokens.push('wait');
    }
  }
  return tokens;
}

/** Waits until the page shows the tokens and the log has the entries, then a moment more. */
async function settle(expected: string[], count: number): Promise<void> {
  // Without this, a step that expects no change passes before the event ran. A `wait` handler
  // waits for a gate, so only its start is waited for.
  await waitForHandlers();
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (visible().join() === expected.join() && log().length >= count) {
      break;
    }
    // The steps run in order, and each waits for the page.
    // oxlint-disable-next-line no-await-in-loop
    await pause(1);
  }
  // A moment for entries that should not be there.
  await pause(4);
}

/** Runs the operation on the page. */
function perform(model: Model, operation: Operation): void {
  switch (operation.kind) {
    case 'toggle':
    case 'push': {
      click(`.${operation.kind}`);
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
    case 'tick':
    case 'bump':
    case 'wait': {
      const buttons = document.querySelectorAll<HTMLElement>(`button.${operation.kind}`);
      buttons[operation.pick % buttons.length]!.click();
      return;
    }
    case 'settle': {
      const pool = model.pendingLoads();
      const load = pool[operation.pick % pool.length]!;
      const same = gate().loads.filter((entry) => entry.id === load.id);
      const entry = same[load.ordinal]!;
      const latest = load.leaf.alive && load.leaf.loads.at(-1) === load;
      // The latest load of a live leaf resolves: its error is the leaf's, which this test leaves.
      if (operation.ok || latest) {
        entry.done({ name: `v${load.id}` });
      } else {
        entry.fail(new Error(`boom${load.id}`));
      }
      return;
    }
    default: {
      const pool = model.pendingRuns();
      const held = pool[operation.pick % pool.length]!;
      const same = holds().filter((entry) => entry.name === held.name);
      same[held.ordinal]!.done();
    }
  }
}

/** The key of a table of the runtime belongs to a live scope. */
function checkKeys(state: State, label: string, keys: Iterable<string>): void {
  for (const key of keys) {
    const owner = parseId(key.slice(0, key.lastIndexOf(':')));
    check(state.scopes.has(owner), `${label} holds ${key}, and its scope is gone`);
  }
}

/** Checks the tables of the runtime against the model. */
function checkTables(state: State, model: Model): void {
  checkKeys(state, 'loads', state.loads.keys());
  checkKeys(state, 'loadingSlots', state.loadingSlots);
  checkKeys(state, 'timers', state.timers.keys());
  checkKeys(state, 'memoControllers', state.memoControllers.keys());
  for (const scope of state.waiters.values()) {
    check(
      state.scopes.get(scope.id) === scope && !scope.gone,
      `a waiter of ${scope.id} outlives it`,
    );
  }
  let pending = 0;
  let loaded = 0;
  for (const leaf of model.leaves) {
    pending += model.pending(leaf) ? 1 : 0;
    loaded += leaf.loadedInBrowser ? 1 : 0;
  }
  expect(state.loadingSlots.size, 'slots that load').toBe(pending);
  expect(state.loads.size, 'memos that loaded in the browser').toBe(loaded);
  expect(state.timers.size, 'timers').toBe(0);
  expect(state.memoControllers.size, 'controllers').toBe(0);
}

async function run(
  scenario: Scenario,
  each: (context: { state: State; model: Model; operation: Operation }) => void,
): Promise<{ state: State; model: Model }> {
  resetGlobals();
  const model = new Model(scenario);
  page = await open(prepared, { startShow: scenario.startShow, startRows: scenario.startRows });
  const state = await import('../../../src/runtime/client/state.ts');
  await settle(model.tokens(), 0);
  expect(visible(), 'the first render').toEqual(model.tokens());
  for (const operation of scenario.operations) {
    if (!model.canRun(operation)) {
      continue;
    }
    const start = log().length;
    perform(model, operation);
    const entries = model.apply(operation);
    // oxlint-disable-next-line no-await-in-loop -- Each step depends on the page after the one before.
    await settle(model.tokens(), start + entries.length);
    expect(log().slice(start).toSorted(), `log after ${operation.kind}`).toEqual(entries);
    expect(visible()).toEqual(model.tokens());
    expect(errors).toEqual([]);
    each({ state, model, operation });
  }
  return { state, model };
}

/** Closes the block, releases every run, settles every load, and checks that nothing is left. */
async function finish(model: Model, state: State): Promise<void> {
  const rest: Operation[] = [];
  if (model.show) {
    rest.push({ kind: 'toggle' });
  }
  for (const operation of rest) {
    const start = log().length;
    perform(model, operation);
    const entries = model.apply(operation);
    // oxlint-disable-next-line no-await-in-loop
    await settle(model.tokens(), start + entries.length);
    expect(log().slice(start).toSorted()).toEqual(entries);
  }
  // A load that settles and a run that settles after the leaf is gone change nothing but a cleanup.
  const drain: Operation[] = [
    ...model.pendingLoads().map((): Operation => ({ kind: 'settle', pick: 0, ok: true })),
    ...model.pendingRuns().map((): Operation => ({ kind: 'release', pick: 0 })),
  ];
  for (const operation of drain) {
    const start = log().length;
    perform(model, operation);
    const entries = model.apply(operation);
    // oxlint-disable-next-line no-await-in-loop
    await settle(model.tokens(), start + entries.length);
    expect(log().slice(start).toSorted(), `late ${operation.kind}`).toEqual(entries);
  }
  expect(visible()).toEqual([]);
  expect(state.scopes.size, 'only the scope of the page is left').toBe(1);
  checkTables(state, model);
  expect(state.loads.size).toBe(0);
  expect(state.loadingSlots.size).toBe(0);
  expect(state.waiters.size, 'waiters').toBe(0);
  // Every run has its cleanup, and every wait its end.
  const balance = new Map<string, number>();
  for (const entry of log()) {
    const [kind, name] = entry.split(':') as [string, string];
    if (kind === 'effect-up') {
      balance.set(name, (balance.get(name) ?? 0) + 1);
    } else if (kind === 'effect-down') {
      balance.set(name, (balance.get(name) ?? 0) - 1);
    }
  }
  for (const [name, count] of balance) {
    expect(count, `effect balance of ${name}`).toBe(0);
  }
}

describe('a leaf that loads again', { timeout: longTest }, () => {
  // async-data.md: only the latest run is written, an older answer that arrives late is dropped.
  // Fixed inputs for the case that random steps seldom reach: two loads in flight, the older one
  // settles first, with a value and with an error.
  it.each([[true], [false]])('ignores a load that a newer one replaced, ok: %s', async (ok) => {
    const { state, model } = await run(
      {
        startShow: true,
        startRows: [],
        operations: [
          { kind: 'bump', pick: 0 },
          { kind: 'bump', pick: 0 },
          { kind: 'wait', pick: 0 },
          { kind: 'settle', pick: 0, ok },
          { kind: 'settle', pick: 0, ok: true },
        ],
      },
      ({ state: now, model: current }) => {
        checkTables(now, current);
      },
    );
    await finish(model, state);
    // The wait ended with the value of the latest load, not of the one that settled first.
    expect(log()).toContain('resolved:top:v102');
  });
});

describe('leaves with async work', { timeout: longTest }, () => {
  // SCP-02 and SCP-03, with ORD-11 and SCP-06: what a closed scope left in a table would show here.
  // oxlint-disable-next-line vitest/expect-expect -- `run` and `finish` hold the assertions.
  it('keeps the page, the log and the tables of the runtime equal to the model', async () => {
    await assertProperty(
      arbitraryScenario(),
      async (scenario) => {
        const { state, model } = await run(scenario, ({ state: now, model: current }) => {
          checkTables(now, current);
        });
        await finish(model, state);
      },
      { runs: pageRuns() },
    );
  });
});

/**
 * Opens the page and pushes a row, so a leaf that the browser renders has its first load pending,
 * then starts a newer load of that leaf. The loads are 11000 (first) and 11001 (latest).
 */
async function superseded(): Promise<void> {
  page = await open(prepared, { startShow: true, startRows: [] });
  click('.push');
  await settle(['leaf:top', 'mine:v100', 'leaf:row100', 'wait'], 0);
  const bumps = document.querySelectorAll<HTMLElement>('button.bump');
  bumps[bumps.length - 1]!.click();
  await settle(['leaf:top', 'mine:v100', 'leaf:row100', 'wait'], 0);
  expect(gate().loads.map((load) => load.id)).toEqual([11000, 11001]);
}

// Found: the `#loading` body of a leaf that the browser renders follows the first load of its
// memo, not the latest one. async-data.md says only the latest run is written and an older answer
// that arrives late is dropped. Input: a leaf rendered by the browser, a bump, then each of the
// three cases below (hand written, since the property avoids them). Proposed fix node:
// loading-first-load.
describe('the first load of a leaf that the browser renders', { timeout: longTest }, () => {
  // Expected: the latest load (11001) is pending, so the fallback shows. Found: the empty body.
  it('does not show the body when only the first load settles', async () => {
    await superseded();
    gate().loads[0]!.done({ name: 'v11000' });
    await settle(['leaf:top', 'mine:v100', 'leaf:row100', 'wait'], 0);
    expect(visible()).toEqual(['leaf:top', 'mine:v100', 'leaf:row100', 'wait']);
  });

  // Expected: the latest load settled, so the body shows its value. Found: the fallback stays
  // until the first load settles.
  it('shows the body when the latest load settles first', async () => {
    await superseded();
    gate().loads[1]!.done({ name: 'v11001' });
    await settle(['leaf:top', 'mine:v100', 'leaf:row100', 'mine:v11001'], 0);
    expect(visible()).toEqual(['leaf:top', 'mine:v100', 'leaf:row100', 'mine:v11001']);
  });

  // Expected: a load that a newer one replaced reports nothing. Found: its error reaches `onError`.
  it('reports no error of a load that a newer load replaced', async () => {
    await superseded();
    gate().loads[0]!.fail(new Error('boom11000'));
    await settle(['leaf:top', 'mine:v100', 'leaf:row100', 'wait'], 0);
    expect(errors).toEqual([]);
  });
});
