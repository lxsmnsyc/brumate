// @vitest-environment happy-dom
/* oxlint-disable vitest/no-conditional-expect -- A model test checks the runtime after the step that ran, so the checks follow the kind of step. */
/**
 * Scope IDs, on the runtime alone (SCP-07).
 *
 * SCP-07 (website/docs/page-format.md, scopes.ts "Scopes that the client creates get negative
 * IDs"): the scopes that the browser makes get the IDs -1, -2, -3 and so on, one after the other
 * and never again, so no ID equals one that the server writes (zero or more). `resetIds` starts
 * again at -1, for the next page. The IDs of a server render are never negative.
 *
 * The model keeps the next ID and the IDs given since the last reset. It knows nothing of the
 * tables.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { createScope, destroy, removeScope, resetIds } from '../../../src/runtime/client/scopes.ts';
import * as scopeModule from '../../../src/runtime/client/scopes.ts';
import { scopes } from '../../../src/runtime/client/state.ts';
import { render } from '../../../src/runtime/server.ts';
import { prepare, release, serverComponent } from '../scope-lifetimes/pages.ts';
import { arbitraryScenario } from '../scope-lifetimes/model.ts';
import type { Prepared, Variant } from '../scope-lifetimes/pages.ts';
import { resetRuntime } from './harness.ts';

beforeEach(resetRuntime);
afterEach(resetRuntime);

type Operation =
  | { kind: 'make'; parent: number | undefined; scopeKind: number }
  | { kind: 'remove'; pick: number }
  | { kind: 'destroy'; pick: number }
  | { kind: 'again' };

const operation: fc.Arbitrary<Operation> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc.record({
      kind: fc.constant('make' as const),
      parent: fc.option(fc.nat(30), { nil: undefined }),
      scopeKind: fc.integer({ min: 1, max: 3 }),
    }),
  },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('remove' as const), pick: fc.nat(30) }) },
  { weight: 2, arbitrary: fc.record({ kind: fc.constant('destroy' as const), pick: fc.nat(30) }) },
  { weight: 1, arbitrary: fc.constant({ kind: 'again' as const }) },
);

describe('client scope IDs (SCP-07)', { timeout: 120_000 }, () => {
  it('counts down from -1 and never gives an ID twice until `resetIds`', async () => {
    await assertProperty(fc.array(operation, { minLength: 1, maxLength: 40 }), (operations) => {
      resetRuntime();
      let expected = -1;
      const given = new Set<number>();
      for (const step of operations) {
        const live = [...scopes.values()];
        if (step.kind === 'again') {
          resetIds();
          expected = -1;
          given.clear();
        } else if (step.kind === 'make') {
          const parent = live.length > 0 ? live[(step.parent ?? 0) % live.length] : undefined;
          const id = createScope(step.scopeKind, step.parent === undefined ? undefined : parent);
          // A negative integer, the next one down, and not one that was given before.
          expect(Number.isInteger(id) && id < 0, `ID ${id} is a negative integer`).toBe(true);
          expect(id).toBe(expected);
          expect(given.has(id), `ID ${id} was given twice`).toBe(false);
          given.add(id);
          expected--;
        } else if (live.length > 0) {
          const scope = live[step.pick % live.length]!;
          if (step.kind === 'remove') {
            removeScope(scope);
          } else {
            destroy(scope);
          }
        }
      }
      // The next scope after any steps still takes the next ID, and a removal gave none back.
      expect(createScope(1)).toBe(expected);
    });
  });

  it('restarts at -1 for a new page', () => {
    for (let count = 0; count < 5; count++) {
      createScope(1);
    }
    resetIds();
    expect(createScope(1)).toBe(-1);
    expect(scopeModule.nextId).toBe(-2);
  });

  describe('server renders', () => {
    const prepared = new Map<Variant, Prepared>();
    afterEach(() => {
      for (const entry of prepared.values()) {
        release(entry);
      }
      prepared.clear();
    });

    it('never write a negative scope ID', async () => {
      prepared.set('flat', prepare('flat'));
      prepared.set('boxed', prepare('boxed'));
      await assertProperty(arbitraryScenario(), async (scenario) => {
        const component = await serverComponent(prepared.get(scenario.boxed ? 'boxed' : 'flat')!);
        const first = await render(component, { ...scenario.start }, { route: 'a' });
        const base = Number(/b-next="(\d+)"/.exec(first.state)![1]);
        const second = await render(component, { ...scenario.start }, { base, route: 'b' });
        for (const rendered of [first, second]) {
          const found = [
            ...(rendered.html + rendered.state).matchAll(/b-b="([^":]+):|<!--[btil]([^:>]+):/g),
          ];
          for (const match of found) {
            const id = (match[1] ?? match[2])!;
            expect(id.startsWith('-'), `server ID ${id}`).toBe(false);
          }
        }
      });
    });
  });
});
