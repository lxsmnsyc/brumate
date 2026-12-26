// @vitest-environment happy-dom
/**
 * Blocks in children that a component passes on (SCP-10).
 *
 * The page puts an `#if` and a `#for` in the children of a component. That component provides a
 * context around them itself, or passes them on to the component that does, through one or two
 * components. The page provides the same context outside.
 *
 * Checks after each command: every reader that a block rendered reads the provider where its
 * children are finally inserted, never the one of the page, also when the browser made it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { click, longTest, open, prepare, release, settleTo } from './harness.ts';
import type { Opened, Prepared } from './harness.ts';

const extra: Record<string, string> = {
  'ctx.ts': `import { createContext } from 'brumate/context';

export const Place = createContext<string>('passed-place');
`,
  'Provider.brm': `<script>
  import { $props, $setContext } from 'brumate/signals';
  import { Place } from './ctx.ts';

  const { tag, children } = $props<{ tag: string; children?: unknown }>();
  $setContext(Place, tag);
</script>

<div class="provider">{children}</div>
`,
  'Reader.brm': `<script>
  import { $getContext, $props } from 'brumate/signals';
  import { Place } from './ctx.ts';

  const { name } = $props<{ name: string }>();
  const place = $getContext(Place, undefined);
</script>

<span class="reader">{name}@{place}</span>
`,
  'Once.brm': `<script>
  import { $props } from 'brumate/signals';
  import Provider from './Provider.brm';

  const { children } = $props<{ children?: unknown }>();
</script>

<Provider tag="inside">{children}</Provider>
`,
  'Twice.brm': `<script>
  import { $props } from 'brumate/signals';
  import Once from './Once.brm';

  const { children } = $props<{ children?: unknown }>();
</script>

<Once>{children}</Once>
`,
};

/** The component around the blocks, which passes its children on 0, 1 or 2 times. */
const holders = [
  { name: 'Provider', attributes: ' tag="inside"' },
  { name: 'Once', attributes: '' },
  { name: 'Twice', attributes: '' },
];

function pageOf(holder: (typeof holders)[number]): string {
  return `<script>
  import { $props, $signal } from 'brumate/signals';
  import Provider from './Provider.brm';
  import Reader from './Reader.brm';
${holder.name === 'Provider' ? '' : `  import ${holder.name} from './${holder.name}.brm';\n`}
  const { startShow, startRows } = $props<{ startShow: boolean; startRows: number }>();
  let show = $signal(startShow);
  let rows = $signal(Array.from({ length: startRows }, (_, index) => index));
  let next = 100;
</script>

<button class="toggle" onClick=(() => (show = !show))>Toggle</button>
<button class="push" onClick=(() => { rows = [...rows, next++]; })>Push</button>
<button class="drop" onClick=(() => (rows = rows.slice(1)))>Drop</button>
<Provider tag="page">
  <${holder.name}${holder.attributes}>
    #if (show) {
      <Reader name="if" />
    }
    #for (row of rows by row) {
      <Reader name=(\`row\${row}\`) />
    }
  </${holder.name}>
</Provider>
`;
}

const prepared: Prepared[] = [];
let opened: Opened | undefined;

beforeAll(() => {
  for (const holder of holders) {
    prepared.push(prepare(`passed-${holder.name}`, pageOf(holder), extra));
  }
});
afterAll(() => {
  for (const page of prepared) {
    release(page);
  }
});
afterEach(() => {
  opened?.stop();
  opened = undefined;
});

function actual(): string {
  return [...document.querySelectorAll('.reader')].map((reader) => reader.textContent).join();
}

const scenario = fc.record({
  holder: fc.nat({ max: holders.length - 1 }),
  startShow: fc.boolean(),
  startRows: fc.nat({ max: 2 }),
  commands: fc.array(fc.constantFrom('toggle', 'push', 'drop'), { minLength: 1, maxLength: 8 }),
});

describe('blocks in passed children', { timeout: longTest }, () => {
  it('reads the contexts where the children are inserted', async () => {
    await assertProperty(scenario, async ({ holder, startShow, startRows, commands }) => {
      opened = await open(prepared[holder]!, { startShow, startRows });
      let show = startShow;
      const rows = Array.from({ length: startRows }, (_, index) => index);
      let next = 100;
      function expected(): string {
        const readers = show ? ['if@inside'] : [];
        for (const row of rows) {
          readers.push(`row${row}@inside`);
        }
        return readers.join();
      }
      expect(actual()).toBe(expected());
      for (const command of commands) {
        if (command === 'toggle') {
          show = !show;
        } else if (command === 'push') {
          rows.push(next++);
        } else {
          rows.shift();
        }
        click(`.${command}`);
        // oxlint-disable-next-line no-await-in-loop
        await settleTo(actual, expected());
        expect(actual()).toBe(expected());
      }
    });
  });
});
