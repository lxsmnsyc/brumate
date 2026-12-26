// @vitest-environment happy-dom
/**
 * Providers of a context in a closing `#if`, with readers in rows of a `#for` and in the children
 * of a provider (SCP-06, SCP-12, TPL-12; context.md, "Providing a value", "Reading a value").
 *
 * Rules of the model:
 *
 * - A provider that renders gives its readers a value that holds a generation. Every provider has
 *   a generation of its own, so the value tells which provider a reader read.
 * - A reader reads the nearest provider above it in the markup, also when it sits in the
 *   children of a component or in a row that the browser adds. Context is static: it keeps that
 *   provider while it lives.
 * - A block that closes takes its providers and readers. A block that opens again renders new
 *   providers, so no reader shows the generation of a provider that closed.
 * - A reader outside every provider gets its fallback, whatever providers opened and closed.
 *
 * Checks after each step: each reader shows the provider that the model names (the generations
 * are bound to model providers on first sight, and never to two), the scopes that provide a value
 * are exactly the live providers, and the nodes of the indexes that are in the page belong to a
 * live scope.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { parseId } from '../../../src/runtime/shared.ts';
import type { ScopeId } from '../../../src/runtime/shared.ts';
import { idle } from '../support/idle.ts';
import { assertProperty } from '../support/run.ts';
import { check, click, errors, longTest, open, pause } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import {
  contextFiles,
  pageRuns,
  prepareFiles,
  releaseFiles,
  resetGlobals,
  staticFiles,
} from './async-pages.ts';
import type * as ClientState from '../../../src/runtime/client/state.ts';

type State = typeof ClientState;

interface Provider {
  id: number;
  tag: 'outer' | 'inner';
  alive: boolean;
}

/** What a reader shows: its name and the provider it reads, if any. */
interface Expected {
  name: string;
  provider: Provider | undefined;
}

type Operation =
  | { kind: 'toggle' }
  | { kind: 'nested' }
  | { kind: 'outside' }
  | { kind: 'push' }
  | { kind: 'dropFirst' }
  | { kind: 'dropLast' };

interface Scenario {
  startShow: boolean;
  startNested: boolean;
  startOutside: boolean;
  startRows: number[];
  operations: Operation[];
}

class Model {
  show: boolean;
  nested: boolean;
  outside: boolean;
  rows: number[];
  next = 100;
  providers: Provider[] = [];
  outer: Provider | undefined;
  /** The provider of the nested block of each row, while it is in the page. */
  inner = new Map<number, Provider>();

  constructor(scenario: Scenario) {
    this.show = scenario.startShow;
    this.nested = scenario.startNested;
    this.outside = scenario.startOutside;
    this.rows = [...scenario.startRows];
    if (this.show) {
      this.openBlock();
    }
  }

  private make(tag: Provider['tag']): Provider {
    const provider: Provider = { id: this.providers.length, tag, alive: true };
    this.providers.push(provider);
    return provider;
  }

  private openBlock(): void {
    this.outer = this.make('outer');
    this.openNested();
  }

  private openNested(): void {
    if (this.nested) {
      for (const row of this.rows) {
        this.inner.set(row, this.make('inner'));
      }
    }
  }

  private closeNested(): void {
    for (const provider of this.inner.values()) {
      provider.alive = false;
    }
    this.inner.clear();
  }

  /** The providers that are alive. */
  live(): Provider[] {
    return this.providers.filter((provider) => provider.alive);
  }

  /** The readers in the page, in the order of the markup. */
  readers(): Expected[] {
    const readers: Expected[] = [];
    if (this.show) {
      readers.push({ name: 'first', provider: this.outer });
      for (const row of this.rows) {
        readers.push({ name: `row${row}`, provider: this.outer });
        const inner = this.inner.get(row);
        if (inner) {
          readers.push({ name: `deep${row}`, provider: inner });
        }
      }
    }
    if (this.outside) {
      readers.push({ name: 'bare', provider: undefined });
    }
    return readers;
  }

  apply(operation: Operation): void {
    switch (operation.kind) {
      case 'toggle': {
        if (this.show) {
          this.closeNested();
          this.outer!.alive = false;
          this.outer = undefined;
        } else {
          this.show = true;
          this.openBlock();
          return;
        }
        this.show = false;
        return;
      }
      case 'nested': {
        this.nested = !this.nested;
        if (this.show) {
          if (this.nested) {
            this.openNested();
          } else {
            this.closeNested();
          }
        }
        return;
      }
      case 'outside': {
        this.outside = !this.outside;
        return;
      }
      case 'push': {
        const row = this.next++;
        this.rows.push(row);
        if (this.show && this.nested) {
          this.inner.set(row, this.make('inner'));
        }
        return;
      }
      default: {
        if (this.rows.length === 0) {
          return;
        }
        const row = operation.kind === 'dropFirst' ? this.rows.shift()! : this.rows.pop()!;
        const inner = this.inner.get(row);
        if (inner) {
          inner.alive = false;
          this.inner.delete(row);
        }
      }
    }
  }
}

function arbitraryScenario(): fc.Arbitrary<Scenario> {
  const operation = fc.constantFrom<Operation>(
    { kind: 'toggle' },
    { kind: 'toggle' },
    { kind: 'nested' },
    { kind: 'outside' },
    { kind: 'push' },
    { kind: 'push' },
    { kind: 'dropFirst' },
    { kind: 'dropLast' },
  );
  return fc.record({
    startShow: fc.boolean(),
    startNested: fc.boolean(),
    startOutside: fc.boolean(),
    startRows: fc.uniqueArray(fc.integer({ min: 0, max: 4 }), { maxLength: 3 }),
    operations: fc.array(operation, { minLength: 1, maxLength: 12 }),
  });
}

let prepared: Prepared;
let page: Opened | undefined;

beforeAll(() => {
  prepared = prepareFiles('context', contextFiles);
});

afterAll(() => {
  releaseFiles(prepared);
});

afterEach(() => {
  page?.stop();
  page = undefined;
  resetGlobals();
});

interface Shown {
  name: string;
  tag?: string;
  gen?: number;
}

function shown(): Shown[] {
  const readers: Shown[] = [];
  for (const element of document.querySelectorAll('.reader')) {
    const [name, tag, gen] = element.textContent!.split(':') as [string, string, string?];
    readers.push(tag === 'none' ? { name } : { name, tag, gen: Number(gen) });
  }
  return readers;
}

/** The names that the page shows, in order. */
function names(): string[] {
  return shown().map((reader) => reader.name);
}

/** Waits until the page shows the readers, and the scopes of the providers are in place. */
async function settle(state: State, model: Model): Promise<void> {
  const expected = model.readers().map((reader) => reader.name);
  const deadline = Date.now() + 3000;
  while (
    Date.now() < deadline &&
    (names().join() !== expected.join() || providing(state) !== model.live().length)
  ) {
    // The steps run in order, and each waits for the page.
    // oxlint-disable-next-line no-await-in-loop
    await pause(1);
  }
  await idle();
}

/** The number of scopes in the page that provide a value of the context. */
function providing(state: State): number {
  let count = 0;
  for (const scope of state.scopes.values()) {
    count += scope.v?.['scope-gen'] === undefined ? 0 : 1;
  }
  return count;
}

const buttons: Record<Operation['kind'], string> = {
  toggle: '.toggle',
  nested: '.nested',
  outside: '.outside',
  push: '.push',
  dropFirst: '.drop-first',
  dropLast: '.drop-last',
};

/** The scope that an index key belongs to. */
function ownerOfKey(key: string): ScopeId {
  return parseId(key.replace(/^[btilP]/, '').split(':')[0]!);
}

/** Binds the generations that the page shows to the providers of the model. */
class Bindings {
  private byProvider = new Map<number, number>();
  private byGen = new Map<number, number>();

  /** Checks one reader, and binds its generation to its provider on first sight. */
  expect(expected: Expected, actual: Shown): void {
    check(actual.name === expected.name, `reader ${actual.name} where ${expected.name} belongs`);
    const provider = expected.provider;
    if (provider === undefined) {
      check(actual.gen === undefined, `${actual.name} reads ${actual.tag}:${actual.gen}`);
      return;
    }
    check(actual.tag === provider.tag, `${actual.name} reads a ${actual.tag} provider`);
    const gen = actual.gen!;
    const bound = this.byProvider.get(provider.id);
    if (bound === undefined) {
      check(!this.byGen.has(gen), `${actual.name} reads generation ${gen} of another provider`);
      this.byProvider.set(provider.id, gen);
      this.byGen.set(gen, provider.id);
    } else {
      check(bound === gen, `${actual.name} reads generation ${gen}, its provider has ${bound}`);
    }
  }

  /** The model provider that a generation was bound to. */
  providerOf(gen: number): number | undefined {
    return this.byGen.get(gen);
  }
}

function checkPage(state: State, model: Model, bindings: Bindings): void {
  const expected = model.readers();
  const actual = shown();
  expect(actual.map((reader) => reader.name)).toEqual(expected.map((reader) => reader.name));
  for (const [at, reader] of expected.entries()) {
    bindings.expect(reader, actual[at]!);
  }
  // The scopes that provide a value are the live providers: a closed provider leaves none.
  const provided: number[] = [];
  for (const scope of state.scopes.values()) {
    const value = scope.v?.['scope-gen'] as { gen: number } | undefined;
    if (value) {
      provided.push(value.gen);
      const owner = bindings.providerOf(value.gen);
      check(
        owner === undefined || model.providers[owner]!.alive,
        `scope ${scope.id} provides the value of a closed provider`,
      );
    }
  }
  expect(provided.length, 'scopes that provide a value').toBe(model.live().length);
  // TPL-12: a node of an index that is in the page belongs to a scope that is in the page.
  for (const [key, node] of state.elements) {
    check(!node.isConnected || state.scopes.has(ownerOfKey(key)), `element ${key} has no scope`);
  }
  for (const [key, node] of state.comments) {
    check(!node.isConnected || state.scopes.has(ownerOfKey(key)), `comment ${key} has no scope`);
  }
}

describe('providers of a context', { timeout: longTest }, () => {
  // SCP-12, SCP-06 and TPL-12 on a page with children, rows and a closing block.
  it('gives each reader the nearest provider that is in the page, and no closed one', async () => {
    await assertProperty(
      arbitraryScenario(),
      async (scenario) => {
        resetGlobals();
        const model = new Model(scenario);
        const bindings = new Bindings();
        page = await open(prepared, { ...scenario });
        const state = await import('../../../src/runtime/client/state.ts');
        await settle(state, model);
        checkPage(state, model, bindings);
        for (const operation of scenario.operations) {
          click(buttons[operation.kind]);
          model.apply(operation);
          // oxlint-disable-next-line no-await-in-loop -- Each step depends on the page after the one before.
          await settle(state, model);
          checkPage(state, model, bindings);
          expect(errors).toEqual([]);
        }
        // Close what is open: no scope provides a value, and no reader of a provider is left.
        for (const operation of [{ kind: 'toggle' }, { kind: 'outside' }] as const) {
          if (operation.kind === 'toggle' ? model.show : model.outside) {
            click(buttons[operation.kind]);
            model.apply(operation);
          }
        }
        await settle(state, model);
        checkPage(state, model, bindings);
        expect(state.scopes.size, 'only the scope of the page is left').toBe(1);
      },
      { runs: pageRuns() },
    );
  });
});

// Found: a component with nothing that changes (no signal, event, binding or effect) leaves its
// scope in `scopes` when its block closes. Cause: its markup has no `b-b` attribute and no comment
// marker, so `destroyNodes` (`scopes.ts`), which finds the scopes of a block by those, cannot reach
// the scope. The block has no scope of its own, so the component is only in `host.owned`, which
// nothing walks when a block closes. SCP-05 says a closed block destroys the components it
// rendered. Cheaper runtime fix than a compiler marker: pass the scopes that the block rendered
// (the `rendered` list, `blocks.ts` near line 43) as `extra` to `destroyNodes`.
// Fixed input: `#if (outside) { <Reader name="bare" /> }` with a reader that only shows its
// props, opened and closed. Expected: only the scope of the page. Found: the scope of the reader
// stays, one more for each time the block opened. Proposed fix node: scope-static-component-leak.
async function openClose(): Promise<number> {
  const files = prepareFiles('static', staticFiles);
  try {
    page = await open(files, {
      startShow: false,
      startNested: false,
      startOutside: false,
      startRows: [],
    });
    const state = await import('../../../src/runtime/client/state.ts');
    await idle();
    click('.outside');
    await idle();
    expect(names()).toEqual(['bare']);
    click('.outside');
    await idle();
    expect(names()).toEqual([]);
    return state.scopes.size;
  } finally {
    releaseFiles(files);
  }
}

describe('a component with no marker in a block that closes', { timeout: longTest }, () => {
  it('leaves no scope of a component that the browser rendered', async () => {
    expect(await openClose()).toBe(1);
  });
});
