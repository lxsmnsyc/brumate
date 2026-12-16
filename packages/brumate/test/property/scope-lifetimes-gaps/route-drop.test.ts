// @vitest-environment happy-dom
/**
 * The scopes that a record with `b-drop` removes when client navigation replaces some routes
 * (SCP-18; client-routes.ts `routeRecord`, `dropScopes`): the scopes under the dropped IDs, by
 * parent or owner, go with their cleanups run once, and no other scope goes.
 *
 * This file loads no page, so the runtime that the hook changes is the one that the test reads.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { ready } from '../../../src/runtime/client-routes.ts';
import { configure, hooks, modules, scopes } from '../../../src/runtime/client/state.ts';
import type { ClientModule } from '../../../src/runtime/client/state.ts';
import { leavePage, leaveRoutes } from '../../../src/runtime/client/resume.ts';
import { writeSlot, writes } from '../../../src/runtime/client/updates.ts';
import { build, forest, plainScope, under } from './harness.ts';
import { resetRuntime } from './harness.ts';

describe('dropping routes (SCP-18)', { timeout: 120_000 }, () => {
  it('drops only the scopes under the IDs of `b-drop`', async () => {
    const route = await ready;
    expect(route).toBeTypeOf('function');
    await assertProperty(
      fc.record({
        shape: forest.map((value) => value.shape),
        drops: fc.array(fc.nat(30), { minLength: 1, maxLength: 3 }),
      }),
      ({ shape, drops }) => {
        resetRuntime();
        const { made, ran } = build(shape);
        const dropped = new Set<number>(drops.map((pick) => made[pick % made.length]!.id));
        const expected = new Set<number>();
        for (const scope of made) {
          if (under(scope, (current) => dropped.has(Number(current.id)))) {
            expected.add(scope.id);
          }
        }
        const script = document.createElement('script');
        script.setAttribute('b-drop', [...dropped].join(','));
        // A record of a later page: no `b-roots`, so its state is added as it is.
        const result = hooks.record!(script, {});
        expect(result).toEqual({});
        for (const scope of made) {
          expect(scopes.has(scope.id), `scope ${scope.id}`).toBe(!expected.has(scope.id));
          expect(ran.get(scope.id) ?? 0, `cleanups of ${scope.id}`).toBe(
            expected.has(scope.id) ? 1 : 0,
          );
        }
      },
    );
  });

  // A record that streams in after routes were left was rendered by the server with its current
  // values, so a write that the page made before the visit must not refresh it: `writes` counts
  // from zero again.
  it.each([
    ['leaveRoutes', leaveRoutes],
    ['leavePage', leavePage],
  ])('counts writes again from zero after %s', async (_name, leave) => {
    await assertProperty(fc.array(fc.nat(9), { minLength: 1, maxLength: 6 }), (values) => {
      resetRuntime();
      configure({ load: () => Promise.resolve({ id: 'M', props: {}, g: [] }) } as never);
      modules.set('M', { g: [] } as unknown as ClientModule);
      const scope = plainScope(1, { m: 'M', s: [-1] });
      for (const value of values) {
        // A value that differs from the slot counts as a write.
        writeSlot(scope, 0, scope.s[0] === value + 10 ? value + 20 : value + 10);
      }
      expect(writes, 'the page wrote').toBeGreaterThan(0);
      leave();
      expect(writes, `after ${_name}`).toBe(0);
      writeSlot(scope, 0, 'next');
      expect(writes, 'a later write counts again').toBe(1);
    });
  });
});
