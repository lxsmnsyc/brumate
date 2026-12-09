// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { parseId } from '../../../src/runtime/shared.ts';
import { render } from '../../../src/runtime/server.ts';
import { assertProperty } from '../support/run.ts';
import { arbitraryScenario, buttons, Model } from './model.ts';
import type { Operation, Scenario } from './model.ts';
import { open, prepare, release, serverComponent } from './pages.ts';
import type { ScopeId } from '../../../src/runtime/shared.ts';
import type * as ClientState from '../../../src/runtime/client/state.ts';
import type { HostProps, Opened, Prepared, Variant } from './pages.ts';

type State = typeof ClientState;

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

function downsOf(raw: string[]): string[] {
  const downs: string[] = [];
  for (const entry of raw) {
    if (entry.startsWith('client-down:')) {
      downs.push(entry);
    }
  }
  return downs;
}

/** The scope IDs that the markup and the state records of a render name. */
function idsOf(rendered: { html: string; state: string }): Set<string> {
  const found = new Set<string>();
  for (const match of (rendered.html + rendered.state).matchAll(
    /b-b="([^":]+):|<!--[btil]([^:>]+):/g,
  )) {
    found.add((match[1] ?? match[2])!);
  }
  return found;
}

function leafTexts(): string[] {
  const texts: string[] = [];
  for (const leaf of document.querySelectorAll('.leaf')) {
    texts.push(leaf.textContent!);
  }
  return texts;
}

/** Waits until the page shows what the model says, and the log has the entries, then a moment more. */
async function settle(expected: string[], count: number): Promise<void> {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    const same = leafTexts().join() === expected.join();
    if (same && log().length >= count) {
      break;
    }
    // The steps must run in order, and each waits for the page.
    // oxlint-disable-next-line no-await-in-loop
    await pause(1);
  }
  // A moment for entries that should not be there.
  await pause(4);
}

/** The name of the component that owns a tick button. */
function ownerOf(button: Element): string {
  const before = button.previousElementSibling;
  return before?.classList.contains('leaf') ? before.textContent! : 'box';
}

/** Applies an operation to the page and to the model. It returns the new log entries and the model's. */
async function applyStep(
  model: Model,
  operation: Operation,
): Promise<{ added: string[]; expected: string[]; closed: string[] }> {
  const start = log().length;
  let picked: string | undefined;
  if (operation.kind === 'tick') {
    const ticks = [...document.querySelectorAll<HTMLElement>('button.tick')];
    if (ticks.length > 0) {
      const button = ticks[operation.pick % ticks.length]!;
      picked = ownerOf(button);
      button.click();
    }
  } else {
    document.querySelector<HTMLElement>(`.${buttons[operation.kind]}`)!.click();
  }
  const { entries, closed } = model.apply(operation, picked);
  await settle(model.leaves(), start + entries.length);
  return { added: log().slice(start), expected: entries, closed };
}

/** Throws when a condition fails, so a check can run inside a loop. */
function check(ok: boolean, message: string): void {
  if (!ok) {
    throw new Error(message);
  }
}

/** Checks the scope tree of the runtime. It returns the number of scopes. */
function checkTree(state: State): number {
  for (const [id, scope] of state.scopes) {
    check(scope.id === id, `the key ${id} of a scope is not its ID ${scope.id}`);
    check(!scope.gone, `scope ${id} is in the map, but gone`);
    if (scope.p) {
      check(state.scopes.get(scope.p.id) === scope.p, `the parent of ${id} is not live`);
      check(scope.p.children?.has(scope) === true, `${id} is not a child of its parent`);
    }
    if (scope.o) {
      check(state.scopes.get(scope.o.id) === scope.o, `the owner of ${id} is not live`);
      check(scope.o.owned?.has(scope) === true, `${id} is not owned by its owner`);
    }
    for (const child of scope.children ?? []) {
      check(state.scopes.get(child.id) === child, `a child of ${id} is not live`);
    }
    for (const child of scope.owned ?? []) {
      check(state.scopes.get(child.id) === child, `a component that ${id} owns is not live`);
    }
  }
  return state.scopes.size;
}

/** The scope that an index key belongs to. */
function ownerOfKey(key: string): ScopeId {
  return parseId(key.replace(/^[btilP]/, '').split(':')[0]!);
}

/** Checks that the nodes of the indexes that are in the page belong to a live scope. */
function checkIndexes(state: State): void {
  for (const [key, node] of state.elements) {
    check(!node.isConnected || state.scopes.has(ownerOfKey(key)), `element ${key} has no scope`);
  }
  for (const [key, node] of state.comments) {
    check(!node.isConnected || state.scopes.has(ownerOfKey(key)), `comment ${key} has no scope`);
  }
}

/**
 * The `client-down` entries of closing the block once, in order. The block is rendered open by the
 * server, or opened by the browser, from a page that starts closed.
 */
async function closingOrder(
  start: HostProps,
  boxed: boolean,
  serverRendered: boolean,
): Promise<string[]> {
  const operations: Operation[] = serverRendered
    ? [{ kind: 'toggle' }]
    : [{ kind: 'toggle' }, { kind: 'toggle' }];
  let downs: string[] = [];
  await run({ start: { ...start, startShow: serverRendered }, boxed, operations }, ({ result }) => {
    downs = downsOf(result.added);
  });
  return downs;
}

async function run(
  scenario: Scenario,
  each: (context: {
    state: State;
    model: Model;
    result: Awaited<ReturnType<typeof applyStep>>;
  }) => void,
): Promise<{ state: State; model: Model }> {
  // A run that failed leaves its page and log behind.
  page?.stop();
  page = undefined;
  delete (globalThis as { scopeLog?: unknown }).scopeLog;
  const model = new Model(scenario);
  const first = model.start();
  page = await open(prepared.get(scenario.boxed ? 'boxed' : 'flat')!, scenario.start);
  const state = await import('../../../src/runtime/client/state.ts');
  await settle(model.leaves(), first.length);
  expect(log().toSorted(), 'the first render').toEqual(first);
  for (const operation of scenario.operations) {
    // oxlint-disable-next-line no-await-in-loop -- Each step depends on the page after the one before.
    each({ state, model, result: await applyStep(model, operation) });
  }
  return { state, model };
}

describe('scope lifetimes', () => {
  it('keeps the page, the log and the scope tree equal to the model after each step', async () => {
    // The number of scopes depends on the shape of the page only, whatever the steps were.
    const sizes = new Map<string, number>();
    await assertProperty(arbitraryScenario(), async (scenario) => {
      await run(scenario, ({ state, model, result }) => {
        // Every leaf that closes runs its cleanups once, and a leaf that opens runs its callback once.
        expect(result.added.toSorted()).toEqual(result.expected);
        expect(leafTexts()).toEqual(model.leaves());
        const size = checkTree(state);
        checkIndexes(state);
        const known = sizes.get(model.shape());
        expect(size, `scopes of ${model.shape()}`).toBe(known ?? size);
        sizes.set(model.shape(), size);
      });
    });
  }, 120_000);

  // Today's orders, pinned so that a timeout or a render mismatch cannot pass as the finding below.
  // The browser opens the block, then closes it; or the server renders it open, then the browser
  // closes it. The rows run `in<r>` before `row<r>`, and the box and `top` swap places.
  describe('the order of the cleanups today', () => {
    const start = { startShow: false, startInner: true, startRows: [1, 2] };
    const cases: [string, boolean, boolean, string[]][] = [
      ['browser, boxed', true, false, ['in1', 'row1', 'in2', 'row2', 'box', 'top']],
      ['server, boxed', true, true, ['in1', 'row1', 'in2', 'row2', 'top', 'box']],
      ['browser, flat', false, false, ['in1', 'row1', 'in2', 'row2', 'top']],
      ['server, flat', false, true, ['in1', 'row1', 'in2', 'row2', 'top']],
    ];
    for (const [label, boxed, rendered, order] of cases) {
      it(`closes ${label}`, async () => {
        const downs = await closingOrder({ ...start, startShow: rendered }, boxed, rendered);
        expect(downs).toEqual(order.map((name) => `client-down:${name}`));
      });
    }
  });

  // Found by this node, see outcome.md (fix node `scope-cleanup-order`): website/docs/effects.md
  // says the cleanups run in the order of the markup. Neither path does: the box and `top` swap
  // places between the paths, and `in<r>` runs before `row<r>`.
  it.fails('runs the cleanups of a closing block in the order of the markup', async () => {
    await assertProperty(arbitraryScenario(), async (scenario) => {
      const markup: string[] = [];
      for (const name of new Model({
        ...scenario,
        start: { ...scenario.start, startShow: true },
      }).names()) {
        markup.push(`client-down:${name}`);
      }
      for (const rendered of [false, true]) {
        // oxlint-disable-next-line no-await-in-loop -- The pages share one document.
        const downs = await closingOrder(scenario.start, scenario.boxed, rendered);
        expect({ rendered, downs }).toEqual({ rendered, downs: markup });
      }
    });
  }, 120_000);

  it('leaves no scope, no cleanup and no node of the closed block after the last step', async () => {
    await assertProperty(arbitraryScenario(), async (scenario) => {
      const { state, model } = await run(scenario, () => {});
      // Close what is open, then every up has its down.
      if (model.show) {
        await applyStep(model, { kind: 'toggle' });
      }
      expect(leafTexts()).toEqual([]);
      const ups = new Map<string, number>();
      for (const entry of log()) {
        const [kind, name] = entry.split(':') as [string, string];
        const [what, phase] = kind.split('-') as [string, string];
        const key = `${what}:${name}`;
        ups.set(key, (ups.get(key) ?? 0) + (phase === 'up' ? 1 : -1));
      }
      for (const [key, balance] of ups) {
        expect(balance, `balance of ${key}`).toBe(0);
      }
      // Only the scope of the host is left.
      expect(checkTree(state)).toBe(1);
      // The nodes of the index that are in the page belong to the host, and to no closed scope.
      for (const [key, node] of state.elements) {
        check(!node.isConnected || ownerOfKey(key) === 0, `element ${key} outlives its block`);
      }
      for (const [key, node] of state.comments) {
        check(!node.isConnected || ownerOfKey(key) === 0, `comment ${key} outlives its block`);
      }
    });
  }, 120_000);

  // Two renders of one page, the second with `base` set to the `b-next` of the first, as the
  // pages of one navigation are, never share a scope ID.
  it('gives the scopes of a later render with base IDs that no earlier render uses', async () => {
    await assertProperty(arbitraryScenario(), async (scenario) => {
      const component = await serverComponent(prepared.get(scenario.boxed ? 'boxed' : 'flat')!);
      const first = await render(component, { ...scenario.start }, { route: 'a' });
      const base = Number(/b-next="(\d+)"/.exec(first.state)![1]);
      const second = await render(component, { ...scenario.start }, { base, route: 'b' });
      const earlier = idsOf(first);
      const later = idsOf(second);
      expect(earlier.size, 'the first render has scopes').toBeGreaterThan(0);
      expect(later.size, 'the second render has scopes').toBeGreaterThan(0);
      for (const id of later) {
        expect(earlier.has(id), `ID ${id} of the second render`).toBe(false);
      }
    });
  }, 120_000);
});
