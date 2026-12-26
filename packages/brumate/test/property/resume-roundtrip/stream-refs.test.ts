// @vitest-environment happy-dom
/**
 * Shared references across the state records of one render (RES-02).
 *
 * The record of a `#loading` body is written after the record of the page. An object that both
 * hold is one object in the browser, so the records share the references of the render. The
 * page passes two objects, which can be one, to a component in the page and to a component in
 * a `#loading` body.
 *
 * Checks: a handler of each component reads the same two objects, and the two of one component
 * are one object exactly when the two props were.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { click, open, prepare, release } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle } from '../support/idle.ts';
import { assertProperty } from '../support/run.ts';

const source = `<script>
  import { $memo, $props } from 'brumate/signals';
  import Reads from './Reads.brm';
  import { load } from './gate.ts';

  const { left, right } = $props<{ left: unknown; right: unknown }>();
  const user = $memo(load(1));
</script>

<Reads name="page" first=left second=right />
#loading {
  <p class="user">{user.name}</p>
  <Reads name="body" first=left second=right />
} #else {
  <p>loading</p>
}
`;

const reads = `<script>
  import { $props } from 'brumate/signals';

  const { name, first, second } = $props<{ name: string; first: unknown; second: unknown }>();
</script>

<button class=(name) onClick=(() => {
  ((globalThis as { sharedReads?: unknown[] }).sharedReads ??= []).push(first, second);
})>Read</button>
`;

const value = fc.oneof(
  fc.record({ n: fc.integer() }),
  fc.array(fc.integer(), { maxLength: 2 }),
  fc.string().map((text) => new Map([[text, { text }]])),
);

const scenario = fc.record({ left: value, right: value, same: fc.boolean() });

const prepared: { page?: Prepared } = {};
let opened: Opened | undefined;

beforeAll(() => {
  prepared.page = prepare('stream-refs', source, { 'Reads.brm': reads });
});
afterAll(() => prepared.page && release(prepared.page));
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

describe('the references of a streamed page', () => {
  it('keeps one object for the page and its #loading body', async () => {
    await assertProperty(
      scenario,
      async ({ left, right, same }) => {
        const props = { left, right: same ? left : right };
        opened = await open(prepared.page!, props);
        const seen: unknown[] = [];
        (globalThis as { sharedReads?: unknown[] }).sharedReads = seen;
        click('.page');
        await idle();
        click('.body');
        await idle();
        expect(seen).toHaveLength(4);
        const [pageLeft, pageRight, bodyLeft, bodyRight] = seen;
        expect(pageLeft).toEqual(props.left);
        expect(pageRight).toEqual(props.right);
        expect(bodyLeft).toBe(pageLeft);
        expect(bodyRight).toBe(pageRight);
        expect(pageLeft === pageRight).toBe(same);
      },
      { runs: 40 },
    );
  });
});
