// @vitest-environment happy-dom
/* oxlint-disable vitest/no-conditional-expect -- A model test checks the runtime after the step that ran, so the checks follow the kind of step. */
/**
 * Scopes that the browser makes or receives, on the runtime alone: the code of a component that
 * the browser renders and its owner (SCP-15), the promise props of a component (SCP-14) and the
 * nodes that a template clone marks (SCP-19).
 *
 * SCP-15 (scopes.ts "A component that the browser renders loads its code, as the components of the
 * page do"): `createScope` with a module asks `options.load` for it once per module, whatever the
 * number of scopes, and the module is a page component. `setOwner` names the owner of the next
 * component only: the scope that `createScope` makes with a module gets it and has it in `owned`,
 * and the one after has none. A scope without a module takes no owner and leaves it for the next.
 *
 * SCP-14 (state.ts `Scope.plain`, `Scope.props`): a promise that a parent passed as a prop stays a
 * promise in the slot of the child, whether it settles or fails, and nothing reports its failure
 * when the child never reads it. `setSlots` takes the list of promise props. Any other promise in
 * a slot, such as the value of a memo or a later slot that holds the prop again, is replaced by its
 * value once it settles.
 *
 * SCP-19 (state.ts `templateNodes`): the nodes at the top of the clone that `rawNodes` makes for a
 * live scope are in `templateNodes` with that scope, and the nodes inside them are not. A replace
 * that destroys the markup between two markers finds the scope by them, with no `b-b` marker, and
 * does not touch the scope of a clone outside the range. The table is a `WeakMap`, so an entry
 * goes with its node, which the tests cannot observe without a collector.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { rawNodes } from '../../../src/runtime/client/children.ts';
import { loadingCode, pageComponents } from '../../../src/runtime/client/code.ts';
import { setSlots } from '../../../src/runtime/client/components.ts';
import { createScope, destroyNodes, setOwner } from '../../../src/runtime/client/scopes.ts';
import {
  configure,
  loading,
  loadingValues,
  modules,
  scopes,
  templateNodes,
} from '../../../src/runtime/client/state.ts';
import type { ClientModule, Scope } from '../../../src/runtime/client/state.ts';
import { check, plainScope, resetRuntime, turns } from './harness.ts';

beforeEach(() => {
  resetRuntime();
  loading.clear();
  pageComponents.clear();
  loadingCode.clear();
  modules.set('fake', { g: [] } as unknown as ClientModule);
});

afterEach(() => {
  resetRuntime();
  loading.clear();
  pageComponents.clear();
  loadingCode.clear();
});

type Make = { module: 'A' | 'B' | 'C' | undefined; owner: boolean; parent: boolean };

describe('a component that the browser renders (SCP-15)', { timeout: 120_000 }, () => {
  it('loads each module once, and gives the owner to the next component only', async () => {
    await assertProperty(
      fc.array(
        fc.record({
          module: fc.constantFrom<'A' | 'B' | 'C' | undefined>('A', 'B', 'C', undefined),
          owner: fc.boolean(),
          parent: fc.boolean(),
        }),
        { minLength: 1, maxLength: 20 },
      ),
      async (makes: Make[]) => {
        resetRuntime();
        loading.clear();
        pageComponents.clear();
        loadingCode.clear();
        const asked: string[] = [];
        configure({
          load: (id: string) => {
            asked.push(id);
            return Promise.resolve({ id, props: {}, g: [] } as unknown as ClientModule);
          },
        } as never);
        // The scope that renders the components, and what it owns, in the model.
        const renderer = plainScope(1000);
        let pending = false;
        const expectedOwned = new Set<number>();
        const modulesSeen = new Set<string>();
        for (const make of makes) {
          if (make.owner) {
            setOwner(renderer);
            pending = true;
          }
          const parent = make.parent ? renderer : undefined;
          const id = createScope(1, parent, make.module);
          const scope = scopes.get(id)!;
          if (make.module !== undefined) {
            modulesSeen.add(make.module);
            expect(scope.m).toBe(make.module);
            if (pending) {
              expect(scope.o, `owner of ${id}`).toBe(renderer);
              expectedOwned.add(id);
              pending = false;
            } else {
              expect(scope.o, `owner of ${id}`).toBeUndefined();
            }
          } else {
            // A scope with no module takes no owner and leaves it for the next component.
            expect(scope.o).toBeUndefined();
          }
        }
        // The owned set is exactly the components that took the owner.
        expect([...(renderer.owned ?? [])].map((scope) => scope.id).toSorted()).toEqual(
          [...expectedOwned].toSorted(),
        );
        // Each module is asked for once, and is a component of the page.
        expect(asked.toSorted()).toEqual([...modulesSeen].toSorted());
        for (const id of modulesSeen) {
          expect(pageComponents.has(id), `${id} is a page component`).toBe(true);
        }
        await turns();
        expect(loadingCode.size, 'no load is left').toBe(0);
        for (const id of modulesSeen) {
          expect(modules.has(id), `${id} is loaded`).toBe(true);
        }
      },
    );
  });
});

describe('promise props (SCP-14)', { timeout: 120_000 }, () => {
  /** A promise that settles when `settle` is called. */
  interface Later {
    promise: Promise<number>;
    settle: () => void;
    ok: boolean;
  }

  // oxlint-disable-next-line unicorn/consistent-function-scoping -- It belongs to the tests of this block.
  function later(ok: boolean, value: number): Later {
    let settle!: () => void;
    const promise = new Promise<number>((done, fail) => {
      settle = () => (ok ? done(value) : fail(new Error(`late ${value}`)));
    });
    return { promise, settle, ok };
  }

  type Slot =
    | { kind: 'plain'; value: number }
    | { kind: 'prop'; which: number }
    | { kind: 'other'; ok: boolean };

  const slot: fc.Arbitrary<Slot> = fc.oneof(
    fc.record({ kind: fc.constant('plain' as const), value: fc.nat(9) }),
    fc.record({ kind: fc.constant('prop' as const), which: fc.nat(2) }),
    fc.record({ kind: fc.constant('other' as const), ok: fc.boolean() }),
  );

  it('keeps a prop promise as it is, and replaces any other promise by its value', async () => {
    await assertProperty(
      fc.record({
        slots: fc.array(slot, { minLength: 1, maxLength: 8 }),
        props: fc.array(fc.boolean(), { minLength: 1, maxLength: 3 }),
        order: fc.boolean(),
      }),
      async ({ slots, props, order }) => {
        resetRuntime();
        modules.set('fake', { g: [] } as unknown as ClientModule);
        // The promises that the parent passes, which the child holds in `props`.
        const given = props.map((ok, index) => later(ok, 100 + index));
        const scope: Scope = plainScope(-1, { m: 'fake', s: [] });
        scope.props = given.map((entry) => entry.promise);
        const values: unknown[] = [];
        const others = new Map<number, Later>();
        for (const [index, entry] of slots.entries()) {
          if (entry.kind === 'plain') {
            values.push(entry.value);
          } else if (entry.kind === 'prop') {
            values.push(given[entry.which % given.length]!.promise);
          } else {
            const made = later(entry.ok, 200 + index);
            others.set(index, made);
            values.push(made.promise);
          }
        }
        // A prop that no slot holds has no reader, so the test handles its failure itself.
        for (const entry of given) {
          if (!values.includes(entry.promise)) {
            entry.promise.catch(() => {});
          }
        }
        setSlots(-1, values);
        // The slots hold what was given, and the list of props is taken.
        expect(scope.props, 'props taken').toBeUndefined();
        expect(scope.s).toEqual(values);
        // The first slot of each prop promise is plain.
        const first = new Set<number>();
        const seen = new Set<unknown>();
        for (const [index, value] of values.entries()) {
          const prop = given.some((entry) => entry.promise === value);
          if (prop && !seen.has(value)) {
            first.add(index);
            seen.add(value);
          }
        }
        expect([...(scope.plain ?? [])].toSorted()).toEqual([...first].toSorted());
        // Settle in an order, then let the writes run.
        const all = [...given, ...others.values()];
        for (const entry of order ? all : all.toReversed()) {
          entry.settle();
        }
        await turns(4);
        for (const [index, value] of values.entries()) {
          const current = scope.s[index];
          const found = given.find((entry) => entry.promise === value);
          const other = others.get(index);
          if (first.has(index)) {
            // A prop promise stays a promise, settled or failed.
            check(current === value, `slot ${index}: the prop promise was replaced`);
          } else if (found?.ok || (other && other.ok)) {
            // A later slot of the same promise, or a promise of its own, takes the value.
            const expected = found ? 100 + given.indexOf(found) : 200 + index;
            check(
              current === expected,
              `slot ${index}: expected ${expected}, got ${String(current)}`,
            );
          } else if (found || other) {
            // A failure is not written: the slot keeps the promise.
            check(current === value, `slot ${index}: a failed promise was replaced`);
          } else {
            check(current === value, `slot ${index}: a plain value changed`);
          }
        }
      },
    );
  });

  it('marks promises that settle later as loading values only for the other slots', () => {
    const entry = later(true, 1);
    const scope = plainScope(-1, { m: 'fake', s: [] });
    scope.props = [entry.promise];
    setSlots(-1, [entry.promise]);
    // The prop is plain, so no write waits on it.
    expect(scope.plain?.has(0)).toBe(true);
    expect(loadingValues.has(entry.promise)).toBe(false);
  });
});

describe('template clones (SCP-19)', { timeout: 120_000 }, () => {
  /** A fragment of top nodes, with a child under each element. */
  // oxlint-disable-next-line unicorn/consistent-function-scoping -- It belongs to the tests of this block.
  function clone(count: number): DocumentFragment {
    const fragment = document.createDocumentFragment();
    for (let index = 0; index < count; index++) {
      if (index % 3 === 1) {
        fragment.append(document.createTextNode(`t${index}`));
      } else if (index % 3 === 2) {
        fragment.append(document.createComment(`c${index}`));
      } else {
        const element = document.createElement('p');
        element.append(document.createElement('span'));
        fragment.append(element);
      }
    }
    return fragment;
  }

  it('marks the top nodes of a clone of a live scope, and no others', async () => {
    await assertProperty(
      fc.record({ count: fc.integer({ min: 0, max: 8 }), live: fc.boolean() }),
      ({ count, live }) => {
        resetRuntime();
        const scope = live ? plainScope(-5) : undefined;
        const fragment = clone(count);
        const top = [...fragment.childNodes];
        const inner = [...fragment.querySelectorAll('span')];
        rawNodes(fragment, live ? -5 : -6);
        for (const node of top) {
          expect(templateNodes.get(node), 'a top node').toBe(scope);
        }
        for (const node of inner) {
          expect(templateNodes.has(node), 'a node inside').toBe(false);
        }
      },
    );
  });

  it('lets a replace find the scopes of the clones in its range, and only those', async () => {
    await assertProperty(
      fc.record({
        before: fc.integer({ min: 0, max: 3 }),
        inside: fc.integer({ min: 0, max: 3 }),
        after: fc.integer({ min: 0, max: 3 }),
        size: fc.integer({ min: 1, max: 3 }),
      }),
      ({ before, inside, after, size }) => {
        resetRuntime();
        const host = document.createElement('div');
        const start = document.createComment('s');
        const end = document.createComment('e');
        let next = -10;
        const groups: [string, number[]][] = [
          ['before', []],
          ['inside', []],
          ['after', []],
        ];
        const counts = [before, inside, after];
        const cleaned: number[] = [];
        function addClones(group: number): void {
          for (let made = 0; made < counts[group]!; made++) {
            const id = next--;
            plainScope(id, { cleanups: new Map([['x', () => cleaned.push(id)]]) });
            const fragment = clone(size);
            rawNodes(fragment, id);
            host.append(fragment);
            groups[group]![1].push(id);
          }
        }
        addClones(0);
        host.append(start);
        addClones(1);
        host.append(end);
        addClones(2);
        // The scope of a clone has no `b-b` on its nodes, so only `templateNodes` names it.
        destroyNodes(undefined, start.nextSibling, end);
        for (const [name, ids] of groups) {
          for (const id of ids) {
            expect(scopes.has(id), `${name} scope ${id} live`).toBe(name !== 'inside');
          }
        }
        // Each cleanup of a destroyed scope ran once.
        expect(cleaned.toSorted()).toEqual(groups[1]![1].toSorted());
      },
    );
  });

  it('keeps its entries in a table that lets go of a node that went', () => {
    expect(templateNodes).toBeInstanceOf(WeakMap);
  });
});
