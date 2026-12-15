// @vitest-environment happy-dom
/* oxlint-disable no-await-in-loop -- The steps of a case run in order, and each waits for the page. */
/**
 * Text inserts write only when the text differs (TPL-07), in a resumed page and in a page that
 * the browser renders.
 *
 * A write of the same text still notifies observers, so the oracle is a `MutationObserver` on
 * the page. A click that moves value from one signal to another leaves each sum as it was: the
 * updates of the inserts run, and no node may change. A click that changes the sum is the
 * control: the same observer sees the new text.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { open, pause, prepare, release } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';

/** Expressions that a swap (`a + 1`, `b - 1`) leaves as they were. */
const invariant = [
  'a + b',
  'b + a',
  '(a + b) * 2',
  `${'`${a + b}`'}`,
  'a + b + 0',
  'a - a + b + a',
];

const shapes = [
  (expression: string) => `<p class="t">{${expression}}</p>`,
  (expression: string) => `<p class="t">x {${expression}} y</p>`,
  (expression: string) => `<p class="t">{${expression}}{${expression}}</p>`,
  (expression: string) => `<p class="t"><b>{${expression}}</b>{${expression}}</p>`,
  (expression: string) => `<textarea class="t" aria-label="l">{${expression}}</textarea>`,
  (expression: string) =>
    `<table><tbody><tr><td class="t">{${expression}}</td></tr></tbody></table>`,
];

function arbitraryPage(): fc.Arbitrary<{ a: number; b: number; parts: string[] }> {
  return fc.record({
    a: fc.integer({ min: 0, max: 5 }),
    b: fc.integer({ min: 0, max: 5 }),
    parts: fc.array(
      fc
        .record({
          shape: fc.constantFrom(...shapes),
          expression: fc.constantFrom(...invariant),
        })
        .map(({ shape, expression }) => shape(expression)),
      { minLength: 1, maxLength: 4 },
    ),
  });
}

function inner(spec: { a: number; b: number; parts: string[] }): string {
  return [
    '<script>',
    "  import { $signal } from 'brumate/signals';",
    `  let a = $signal(${spec.a});`,
    `  let b = $signal(${spec.b});`,
    '</script>',
    '<button class="swap" onClick=(() => { a = a + 1; b = b - 1; (globalThis as any).propertyClicks++; })>S</button>',
    '<button class="up" onClick=(() => { a = a + 1; (globalThis as any).propertyClicks++; })>U</button>',
    ...spec.parts,
    '',
  ].join('\n');
}

const host = [
  '<script>',
  "  import { $signal } from 'brumate/signals';",
  "  import Inner from './Inner.brm';",
  '  let on = $signal(false);',
  '</script>',
  '<button class="show" onClick=(() => { on = true; (globalThis as any).propertyClicks++; })>Show</button>',
  '<section class="srv"><Inner /></section>',
  '<section class="cli">',
  '  #if (on) {',
  '    <Inner />',
  '  }',
  '</section>',
  '',
].join('\n');

let prepared: Prepared | undefined;
let opened: Opened | undefined;

afterEach(() => {
  opened?.stop();
  opened = undefined;
  if (prepared) {
    release(prepared);
  }
  prepared = undefined;
});

async function click(selector: string): Promise<void> {
  const button = document.querySelector<HTMLElement>(selector);
  if (button === null) {
    throw new Error(`No button ${selector}`);
  }
  const before = (globalThis as { propertyClicks?: number }).propertyClicks ?? 0;
  button.click();
  const deadline = Date.now() + 3000;
  while (((globalThis as { propertyClicks?: number }).propertyClicks ?? 0) === before) {
    if (Date.now() > deadline) {
      throw new Error(`The handler of ${selector} did not run`);
    }
    await pause(1);
  }
  await pause(3);
}

describe('text inserts', () => {
  it('TPL-07: an update that leaves the text as it was changes no node, and one that changes it does', async () => {
    let controls = 0;
    await assertProperty(
      fc.record({ spec: arbitraryPage(), swaps: fc.integer({ min: 1, max: 3 }) }),
      async ({ spec, swaps }) => {
        prepared = prepare('text', host, { 'Inner.brm': inner(spec) });
        (globalThis as { propertyClicks?: number }).propertyClicks = 0;
        opened = await open(prepared, {});
        await click('.show');
        const records: MutationRecord[] = [];
        const observer = new MutationObserver((list) => records.push(...list));
        observer.observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true,
          attributes: true,
        });
        // Every swap, the first of a page too, leaves each sum as it was.
        for (let swap = 0; swap < swaps; swap++) {
          for (const container of ['.srv', '.cli']) {
            await click(`${container} .swap`);
          }
        }
        records.push(...observer.takeRecords());
        const changed = records.map(
          (record) => `${record.type} ${record.target.nodeName} ${record.attributeName ?? ''}`,
        );
        expect(changed, `swaps ${swaps}\n${inner(spec)}`).toEqual([]);

        // The control: a click that changes the sum changes the text, so the observer is live.
        const before = document.body.textContent;
        await click('.srv .up');
        await click('.cli .up');
        records.push(...observer.takeRecords());
        expect(document.body.textContent).not.toBe(before);
        expect(records.length).toBeGreaterThan(0);
        controls++;
        observer.disconnect();
      },
      { runs: Math.min(Number(process.env.FC_RUNS ?? 100), 300) },
    );
    expect(controls).toBeGreaterThan(0);
  }, 3_600_000);
});
