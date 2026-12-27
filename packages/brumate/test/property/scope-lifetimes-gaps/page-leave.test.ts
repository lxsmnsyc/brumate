// @vitest-environment happy-dom
/* oxlint-disable vitest/no-conditional-expect -- A model test checks the page after the command that ran, so the checks follow the kind of command. */
/**
 * What leaving a page and replacing routes drop (SCP-17, SCP-18).
 *
 * SCP-17 (resume.ts `leavePage`, docs: "Cleanups run. Loaded modules and parts stay"): after any
 * steps on a page, `leavePage` runs the cleanups of every scope that is live, once each, and
 * leaves no scope, no indexed node and no unindexed range. Loaded modules stay. The IDs of the
 * scopes that the browser makes start again at -1. A second call runs nothing.
 *
 * SCP-18 (resume.ts `removeRoot` and `leaveRoutes`, client-routes.ts `b-drop`): `removeRoot(root)`
 * removes the scopes of that render and the scopes inside them, whoever made those, and no other
 * scope; their cleanups run once, and the markup stays. `leaveRoutes` removes no scope and runs no
 * cleanup: it only stops reading. A record with `b-drop` removes the scopes under the dropped IDs
 * and no other scope. `removeRoot` also drops the index entries of nodes that left the page, and
 * keeps those of nodes that are in it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { idle } from '../support/idle.ts';
import { assertProperty, defaultRuns } from '../support/run.ts';
import { arbitraryScenario, buttons, Model } from '../scope-lifetimes/model.ts';
import type { Operation, Scenario } from '../scope-lifetimes/model.ts';
import { open, prepare, release } from '../scope-lifetimes/pages.ts';
import type { Opened, Prepared, Variant } from '../scope-lifetimes/pages.ts';
import { comments, elements, refs, scopes } from '../../../src/runtime/client/state.ts';
import { leaveRoutes, removeRoot } from '../../../src/runtime/client/resume.ts';
import { build, forest, resetRuntime, under } from './harness.ts';

/** Page cases cost a compile-free render and resume each: fewer than the model cases. */
function pageRuns(): number {
  const value = Number(process.env.FC_RUNS);
  const total = Number.isInteger(value) && value > 0 ? value : defaultRuns;
  return Math.min(100, Math.max(10, Math.ceil(total / 4)));
}

const prepared = new Map<Variant, Prepared>();
let page: Opened | undefined;

beforeAll(() => {
  prepared.set('flat', prepare('flat'));
  prepared.set('boxed', prepare('boxed'));
});

afterAll(() => {
  for (const entry of prepared.values()) {
    release(entry);
  }
});

afterEach(() => {
  page?.stop();
  page = undefined;
  delete (globalThis as { scopeLog?: unknown }).scopeLog;
});

function log(): string[] {
  return ((globalThis as { scopeLog?: string[] }).scopeLog ??= []);
}

function pause(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms));
}

function leafTexts(): string[] {
  const texts: string[] = [];
  for (const leaf of document.querySelectorAll('.leaf')) {
    texts.push(leaf.textContent!);
  }
  return texts;
}

/** Waits until the page shows what the model says and the log has the entries, and no work is left. */
async function settle(expected: string[], count: number): Promise<void> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    if (leafTexts().join() === expected.join() && log().length >= count) {
      break;
    }
    // oxlint-disable-next-line no-await-in-loop -- The steps run in order.
    await pause(1);
  }
  await idle();
}

/** Opens the page for a scenario and runs its steps. It returns the model of the page after them. */
async function run(scenario: Scenario): Promise<Model> {
  page?.stop();
  page = undefined;
  delete (globalThis as { scopeLog?: unknown }).scopeLog;
  const model = new Model(scenario);
  const first = model.start();
  page = await open(prepared.get(scenario.boxed ? 'boxed' : 'flat')!, scenario.start);
  await settle(model.leaves(), first.length);
  for (const operation of scenario.operations) {
    const start = log().length;
    let picked: string | undefined;
    if (operation.kind === 'tick') {
      const ticks = [...document.querySelectorAll<HTMLElement>('button.tick')];
      if (ticks.length > 0) {
        const button = ticks[operation.pick % ticks.length]!;
        const before = button.previousElementSibling;
        picked = before?.classList.contains('leaf') ? before.textContent! : 'box';
        button.click();
      }
    } else {
      document
        .querySelector<HTMLElement>(
          `.${buttons[operation.kind as Exclude<Operation['kind'], 'tick'>]}`,
        )!
        .click();
    }
    const { entries } = model.apply(operation, picked);
    // oxlint-disable-next-line no-await-in-loop -- Each step depends on the page after the one before.
    await settle(model.leaves(), start + entries.length);
  }
  return model;
}

/** The entries that closing every live leaf adds, as a sorted list. */
function leaving(model: Model): string[] {
  const entries: string[] = [];
  for (const [name, instance] of model.live) {
    entries.push(`client-down:${name}`);
    if (instance.effectRuns > 0) {
      entries.push(`effect-down:${name}`);
    }
  }
  return entries.toSorted();
}

describe('leaving a page (SCP-17)', () => {
  it('runs each live cleanup once, empties the tables and keeps the modules', async () => {
    await assertProperty(
      arbitraryScenario(),
      async (scenario) => {
        const model = await run(scenario);
        const state = await import('../../../src/runtime/client/state.ts');
        const resume = await import('../../../src/runtime/client/resume.ts');
        const made = await import('../../../src/runtime/client/scopes.ts');
        const loaded = state.modules.size;
        expect(loaded, 'the page loaded modules').toBeGreaterThan(0);
        const start = log().length;
        resume.leavePage();
        expect(log().slice(start).toSorted()).toEqual(leaving(model));
        expect(state.scopes.size, 'scopes').toBe(0);
        expect(state.comments.size, 'comments').toBe(0);
        expect(state.elements.size, 'elements').toBe(0);
        expect(state.modules.size, 'modules stay').toBe(loaded);
        expect(state.loads.size + state.loadingSlots.size + state.timers.size).toBe(0);
        expect(state.memoControllers.size).toBe(0);
        // The next page starts its IDs again.
        expect(made.createScope(1)).toBe(-1);
        state.scopes.clear();
        // A second call has nothing left to run.
        const again = log().length;
        resume.leavePage();
        expect(log().length, 'a second leave runs nothing').toBe(again);
      },
      { runs: pageRuns() },
    );
  }, 120_000);
});

describe('replacing roots (SCP-18)', () => {
  it('removes the scopes of a render with a `removeRoot`, and leaves the markup', async () => {
    await assertProperty(
      arbitraryScenario(),
      async (scenario) => {
        const model = await run(scenario);
        const state = await import('../../../src/runtime/client/state.ts');
        const resume = await import('../../../src/runtime/client/resume.ts');
        const html = document.body.innerHTML;
        const start = log().length;
        // Leaving routes only stops reading: no scope goes, nothing is cleaned.
        const before = state.scopes.size;
        resume.leaveRoutes();
        expect(state.scopes.size, 'scopes after leaveRoutes').toBe(before);
        expect(log().length, 'no cleanup after leaveRoutes').toBe(start);
        // Another root leaves this page alone.
        resume.removeRoot('elsewhere');
        expect(state.scopes.size, 'scopes after another root').toBe(before);
        expect(log().length).toBe(start);
        // The root of the page removes every scope of it, also those that the browser made.
        resume.removeRoot('0');
        expect(log().slice(start).toSorted()).toEqual(leaving(model));
        expect(state.scopes.size, 'scopes').toBe(0);
        expect(state.refs.has('0')).toBe(false);
        expect(document.body.innerHTML, 'the markup stays').toBe(html);
      },
      { runs: pageRuns() },
    );
  }, 120_000);

  it('drops only the scopes under the roots that it names (removeRoot)', async () => {
    await assertProperty(forest, ({ shape, removals }) => {
      resetRuntime();
      const { made, ran } = build(shape);
      for (const root of ['A', 'B', 'C']) {
        refs.set(root, []);
      }
      // One node in the page and one that left it, in each index. `removeRoot` drops the entries
      // of nodes that are not in the page, and keeps the others.
      const attached = document.createElement('i');
      document.body.append(attached);
      for (const index of [comments, elements]) {
        index.set('kept', attached as never);
        index.set('left', document.createElement('i') as never);
      }
      const gone = new Set<number>();
      const removedRoots = new Set<string>();
      for (const root of removals) {
        for (const scope of made) {
          if (under(scope, (current) => current.r === root)) {
            gone.add(scope.id);
          }
        }
        removeRoot(root);
        for (const scope of made) {
          expect(scopes.has(scope.id), `scope ${scope.id} after ${root}`).toBe(!gone.has(scope.id));
          // Each cleanup of a removed scope ran once, and none of a scope that stays.
          expect(ran.get(scope.id) ?? 0, `cleanups of ${scope.id}`).toBe(
            gone.has(scope.id) ? 1 : 0,
          );
        }
        removedRoots.add(root);
        for (const index of [comments, elements]) {
          expect(index.has('kept'), 'a node in the page keeps its entry').toBe(true);
          expect(index.has('left'), 'a node out of the page loses its entry').toBe(false);
        }
        for (const other of ['A', 'B', 'C']) {
          expect(refs.has(other), `refs of ${other}`).toBe(!removedRoots.has(other));
        }
      }
      // Leaving routes removes nothing more.
      const size = scopes.size;
      leaveRoutes();
      expect(scopes.size).toBe(size);
    });
  });
});
