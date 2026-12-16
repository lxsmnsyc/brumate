// @vitest-environment happy-dom
// oxlint-disable vitest/expect-expect -- The properties assert in helper functions.
/**
 * Spread props of a component (ORD-18). Invariant: after each update of the spread, a prop of
 * the child is the value that the spread has for its name, or undefined when the spread no
 * longer has the name, and a prop written after the spread keeps its own value.
 */
import { describe, expect, it, vi } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { dropLog, loadPages, pageRuns } from '../update-order/support.ts';

const names = ['a', 'b', 'c', 'd'] as const;
type Name = (typeof names)[number];

/** The spread object of a step: some of the names, each with a value. */
type Spread = Partial<Record<Name, number>>;

/** The name that the page writes after the spread. */
const after: Name = 'd';
const afterValue = 'D';

function arbitrarySpread(): fc.Arbitrary<Spread> {
  return fc.record(
    {
      a: fc.integer({ min: 0, max: 9 }),
      b: fc.integer({ min: 0, max: 9 }),
      c: fc.integer({ min: 0, max: 9 }),
      d: fc.integer({ min: 0, max: 9 }),
    },
    { requiredKeys: [] },
  );
}

function literal(spread: Spread): string {
  const fields = Object.entries(spread).map(([name, value]) => `${name}: ${value}`);
  return `{ ${fields.join(', ')} }`;
}

function printPage(initial: Spread, steps: Spread[]): string {
  const buttons = steps.map(
    (spread, index) =>
      `<button class="step-${index}" onClick=(() => (extra = ${literal(spread)}))>Step</button>`,
  );
  return `<script>
  import { $signal } from 'brumate/signals';
  import Child from './Child.brm';

  let extra = $signal<Record<string, number>>(${literal(initial)});
</script>

${buttons.join('\n')}
<Child {...extra} ${after}="${afterValue}" />
`;
}

const child = `<script>
  import { $props } from 'brumate/signals';

  const { a, b, c, d } = $props();
</script>

<p class="a">{a === undefined ? 'u' : a}</p>
<p class="b">{b === undefined ? 'u' : b}</p>
<p class="c">{c === undefined ? 'u' : c}</p>
<p class="d">{d === undefined ? 'u' : d}</p>
`;

/** What the child shows for a spread. */
function expectedProps(spread: Spread): string[] {
  return names.map((name) => {
    if (name === after) {
      return afterValue;
    }
    return String(spread[name] ?? 'u');
  });
}

function shown(): string[] {
  return names.map((name) => document.querySelector(`.${name}`)!.textContent!);
}

describe('spread props of a component', () => {
  it('shows the spread, drops names that are gone, and keeps the props after it', async () => {
    await assertProperty(
      fc.record({
        // The server renders an empty spread: the browser knows the names of its updates only.
        initial: fc.constant<Spread>({}),
        steps: fc.array(arbitrarySpread(), { minLength: 1, maxLength: 6 }),
        // A click order that repeats steps and returns to old ones.
        order: fc.array(fc.nat(), { minLength: 1, maxLength: 8 }),
      }),
      async ({ initial, steps, order }) => {
        const page = await loadPages({
          'Page.brm': printPage(initial, steps),
          'Child.brm': child,
        });
        try {
          // The server renders the child with the first spread.
          expect(shown()).toEqual(expectedProps(initial));
          for (const pick of order) {
            const index = pick % steps.length;
            document.querySelector<HTMLElement>(`.step-${index}`)!.click();
            const expected = expectedProps(steps[index]!);
            // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
            await vi.waitFor(() => expect(shown()).toEqual(expected), { timeout: 5000 });
            // oxlint-disable-next-line no-await-in-loop -- A late write would change the props.
            await new Promise((done) => setTimeout(done, 5));
            expect(shown()).toEqual(expected);
          }
        } finally {
          page.stop();
          dropLog();
        }
      },
      { runs: Math.min(pageRuns(), 500) },
    );
  }, 300_000);

  // Pinned counterexample (proposed fix-spread-props-server-keys, found by the property with a
  // generated initial spread, seed 20261209, shrunk to this input). The names that the server
  // rendered in the spread are not in `spreadKeys` of the browser, so the first update that drops
  // one leaves its value in the child. Today `a` still shows 0. It passes when fixed.
  it.fails('drops a name that the server rendered in the spread', async () => {
    const initial: Spread = { a: 0 };
    const steps: Spread[] = [{ b: 1 }, {}];
    const page = await loadPages({ 'Page.brm': printPage(initial, steps), 'Child.brm': child });
    try {
      expect(shown()).toEqual(expectedProps(initial));
      for (const [index, spread] of steps.entries()) {
        document.querySelector<HTMLElement>(`.step-${index}`)!.click();
        // oxlint-disable-next-line no-await-in-loop -- Each click waits for the one before.
        await new Promise((done) => setTimeout(done, 50));
        expect(shown()).toEqual(expectedProps(spread));
      }
    } finally {
      page.stop();
      dropLog();
    }
  });
});
