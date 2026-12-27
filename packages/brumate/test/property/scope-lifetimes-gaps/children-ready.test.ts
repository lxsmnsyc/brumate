// @vitest-environment happy-dom
/* oxlint-disable vitest/no-conditional-expect -- A model test checks the runtime after the step that ran, so the checks follow the kind of step. */
/**
 * Children that the server rendered, inserted by the browser before their code has loaded
 * (SCP-11), on the runtime alone.
 *
 * Rules (children.ts `RenderedChildren.render`, `childrenReady`): an insert that runs before the
 * code of its children holds its place with a marker. When the code has loaded, and the scope that
 * wrote the children is in the page, the children render at the marker, once, and the marker goes.
 * An insert after the code has loaded renders at once. Each insert makes its own render, so `n`
 * inserts give `n` renders, in the places of the inserts and in the same order. `childrenReady`
 * gives nothing when no children wait for code, and otherwise a promise that settles when the code
 * of every waiting child of the scope, and of the scopes above it, has loaded.
 *
 * The model is a list of inserts, each with the text of its place. It knows nothing of markers.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { RenderedChildren, childrenReady } from '../../../src/runtime/client/children.ts';
import { loadingCode, pageComponents } from '../../../src/runtime/client/code.ts';
import { configure, loading, scopes } from '../../../src/runtime/client/state.ts';
import type { ClientModule } from '../../../src/runtime/client/state.ts';
import { adopt, plainScope, resetRuntime, turns } from './harness.ts';

/** A load of a module that waits until `open` is called. */
function gate(): { open: () => void; calls: string[] } {
  let open!: () => void;
  const opened = new Promise<void>((done) => (open = done));
  const calls: string[] = [];
  configure({
    load: async (id: string) => {
      calls.push(id);
      await opened;
      // Every export of the module renders the same child.
      // oxlint-disable-next-line unicorn/consistent-function-scoping -- It belongs to the tests of this block.
      const render = (): string => '<b class="child">c</b>';
      const exports = new Proxy(
        { id, props: {}, g: [] },
        {
          get: (target, name) => {
            if (typeof name === 'string' && /^h\d/.test(name)) {
              return render;
            }
            return target[name as keyof typeof target];
          },
        },
      );
      return exports as unknown as ClientModule;
    },
    listen: () => {},
  } as never);
  return { open, calls };
}

beforeEach(() => {
  resetRuntime();
  loading.clear();
  pageComponents.clear();
  loadingCode.clear();
  document.body.innerHTML = '';
});

afterEach(() => {
  resetRuntime();
  loading.clear();
  pageComponents.clear();
  loadingCode.clear();
  document.body.innerHTML = '';
});

/** The text of the page, with one letter for each place and one star for each child. */
function shape(): string {
  let text = '';
  for (const node of document.body.childNodes) {
    if (node.nodeType === 3) {
      text += node.textContent;
    } else if (node.nodeType === 1 && (node as Element).classList.contains('child')) {
      text += '*';
    } else if (node.nodeType === 8) {
      text += `[${(node as Comment).data}]`;
    }
  }
  return text;
}

describe('children that insert before their code loads (SCP-11)', { timeout: 120_000 }, () => {
  it('render once at each place when the code has loaded, in the order of the inserts', async () => {
    await assertProperty(
      fc.record({
        before: fc.integer({ min: 1, max: 4 }),
        after: fc.integer({ min: 0, max: 3 }),
        // The scope that wrote the children is in the page at the insert, or comes after it.
        scopeFirst: fc.boolean(),
        // The code has loaded at the insert, while the scope is not in the page yet.
        codeFirst: fc.boolean(),
      }),
      async ({ before, after, scopeFirst, codeFirst }) => {
        resetRuntime();
        loading.clear();
        pageComponents.clear();
        loadingCode.clear();
        document.body.innerHTML = '';
        const code = gate();
        if (scopeFirst) {
          plainScope(7);
        }
        const children = new RenderedChildren(7, 'Page#h1');
        const places: string[] = [];
        const early = codeFirst && !scopeFirst;
        if (early) {
          const loadedFirst = children.load();
          code.open();
          await loadedFirst;
          expect(children.loaded).toBe(true);
        }
        // Inserts that run before the code: each holds a place and writes a letter after it.
        for (let index = 0; index < before; index++) {
          const out = children.render(scopeFirst ? scopes.get(7) : undefined);
          expect(
            typeof out === 'string' && out.startsWith('<!--C'),
            'a marker holds the place',
          ).toBe(true);
          document.body.insertAdjacentHTML('beforeend', `${out}${String.fromCharCode(97 + index)}`);
          places.push(String.fromCharCode(97 + index));
        }
        if (!scopeFirst) {
          plainScope(7);
        }
        // Nothing renders before the code is there.
        expect(code.calls.length, 'one request for the code').toBe(1);
        expect(document.body.querySelectorAll('.child').length).toBe(0);
        code.open();
        await turns(6);
        // Each insert has its render at its place: a star before the letter of its place.
        expect(shape()).toBe(places.map((place) => `*${place}`).join(''));
        expect(document.querySelectorAll('.child').length, 'rendered once each').toBe(before);
        expect(children.loaded).toBe(true);
        // An insert after the code renders at once, with no marker.
        for (let index = 0; index < after; index++) {
          const out = children.render(scopes.get(7));
          expect(typeof out === 'string' && out.includes('class="child"')).toBe(true);
          expect(String(out).includes('<!--C')).toBe(false);
        }
        expect(code.calls.length, 'the code is not asked for again').toBe(1);
      },
    );
  });

  it('gives nothing to wait for when no children wait, and the loads when some do', async () => {
    await assertProperty(
      fc.record({
        depth: fc.integer({ min: 0, max: 3 }),
        // The levels of the chain that hold children, from the scope up.
        holders: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 4, maxLength: 4 }),
        viaOwner: fc.boolean(),
      }),
      async ({ depth, holders, viaOwner }) => {
        resetRuntime();
        loading.clear();
        pageComponents.clear();
        loadingCode.clear();
        const code = gate();
        // A chain of scopes, each the parent (or owner) of the one below it.
        const chain = [];
        for (let level = 3; level >= 0; level--) {
          const scope = plainScope(level + 1);
          if (chain.length > 0) {
            // The scope made before this one is above it.
            const above = chain.at(-1)!;
            if (viaOwner) {
              scope.o = above;
              (above.owned ??= new Set()).add(scope);
            } else {
              adopt(above, scope);
            }
          }
          chain.push(scope);
        }
        chain.reverse();
        // chain[0] is the scope the code runs in; chain[3] is the top.
        const waiting: RenderedChildren[] = [];
        for (const [level, count] of holders.entries()) {
          for (let made = 0; made < count; made++) {
            const children = new RenderedChildren(1, `Page#h${level}${made}`);
            chain[level]!.s.push(children);
            waiting.push(children);
          }
        }
        const start = chain[depth]!;
        // The children that wait are those of the start scope and the scopes above it.
        const expected = holders.slice(depth).reduce((sum, count) => sum + count, 0);
        const ready = childrenReady(start);
        if (expected === 0) {
          expect(ready, 'nothing waits').toBeUndefined();
          return;
        }
        expect(ready, 'something waits').toBeInstanceOf(Promise);
        let done = false;
        void ready!.then(() => (done = true));
        await turns(2);
        expect(done, 'the code has not loaded').toBe(false);
        code.open();
        await ready;
        const above = new Set(chain.slice(depth).flatMap((scope) => scope.s));
        for (const children of waiting) {
          expect(children.loaded, 'a waiting child loaded').toBe(above.has(children));
        }
      },
    );
  });

  it('gives nothing when the scope is missing', () => {
    expect(childrenReady(undefined)).toBeUndefined();
  });
});
