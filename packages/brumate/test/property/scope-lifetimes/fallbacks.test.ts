// @vitest-environment happy-dom
// The components in the fallback of a block are destroyed, with their cleanups, when the body
// takes its place.
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { errors, gate, open } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle } from '../support/idle.ts';
import { log, prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';

const prepared: Prepared[] = [];
let page: Opened | undefined;

afterAll(() => {
  for (const entry of prepared) {
    releaseFiles(entry);
  }
});

afterEach(() => {
  page?.stop();
  page = undefined;
  resetGlobals();
});

/** A component that logs when its `$client` callback runs, and in its cleanup. */
function component(body: string): string {
  return `<script>
  import { $client, $props } from 'brumate/signals';

  const { name, gone, children } = $props<{
    name: string;
    gone?: () => void;
    children?: unknown;
  }>();

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`up:\${name}\`);
    return () => {
      log.push(\`down:\${name}\`);
      gone?.();
    };
  }, 'load');
</script>

${body}
`;
}

/** A page with the block in a block that the toggle button closes. */
function prepare(block: string): Prepared {
  const source = `<script>
  import { $memo, $props, $signal } from 'brumate/signals';
  import { load } from './gate.ts';
  import Leaf from './Leaf.brm';
  import Box from './Box.brm';
  import Bare from './Bare.brm';
  import Slow from './Slow.brm';

  const { startRows } = $props<{ startRows: number[] }>();
  let rows = $signal<number[]>(startRows);
  let others = $signal([1, 2]);
  let inner = $signal(true);
  let show = $signal(true);
  let next = $signal(1);
  let version = $signal(1);
  const data = $memo(load(version));
</script>

<button class="push" onClick=(() => { rows = [...rows, next]; next++; })>Push</button>
<button class="clear" onClick=(() => (rows = []))>Clear</button>
<button class="toggle" onClick=(() => (show = !show))>Show</button>
<button class="more" onClick=(() => (others = [...others, 3]))>More</button>
<button class="reverse" onClick=(() => (others = [...others].reverse()))>Reverse</button>
<button class="reload" onClick=(() => version++)>Reload</button>
#if (show) {
  <section>
${block}
  </section>
}
`;
  const entry = prepareFiles('fallbacks', {
    'Page.brm': source,
    'Leaf.brm': component('<i>{name}</i>'),
    'Box.brm': component('<div>{children}</div>'),
    'Bare.brm': component(''),
    'Slow.brm': component('<i>{name}</i>').replace('$client(() =>', '$client(async () =>'),
  });
  prepared.push(entry);
  return entry;
}

const ROW = '<Leaf name=(`row${row}`) />';

function forBlock(fallback: string, window = ''): string {
  return `#for (row of rows by row)${window} {
  ${ROW}
} #else {
  ${fallback}
}`;
}

/** Clicks a button, then waits for the page and for the callbacks that it starts. */
async function click(name: string): Promise<void> {
  document.querySelector<HTMLElement>(`.${name}`)!.click();
  await settle();
}

async function settle(): Promise<void> {
  await idle();
  await new Promise((done) => setTimeout(done, 5));
  await idle();
}

/** The log from `from` on. */
function since(from: number): string[] {
  return log().slice(from);
}

/** The names of the scopes of components that the client holds, by their files. */
async function components(compiled: Prepared): Promise<string[]> {
  const { scopes } = await import('../../../src/runtime/client/state.ts');
  const names: string[] = [];
  for (const scope of scopes.values()) {
    const file = scope.m === undefined ? undefined : compiled.ids.get(scope.m);
    if (file !== undefined && file !== 'Page.brm') {
      names.push(file);
    }
  }
  return names.toSorted();
}

async function start(compiled: Prepared, startRows: number[]): Promise<void> {
  resetGlobals();
  page = await open(compiled, { startRows });
  await settle();
}

interface Shape {
  name: string;
  block: string;
  /** The cleanups of the fallback, in order. */
  down: string[];
  /** The text of the block after the first and the second push, when not `row1` and `row2`. */
  texts?: string[];
}

const leaf = '<Leaf name="E" />';

const shapes: Shape[] = [
  { name: 'a component', block: forBlock(leaf), down: ['down:E'] },
  {
    name: 'a component with a child',
    block: forBlock(`<Box name="B">${leaf}</Box>`),
    down: ['down:E', 'down:B'],
  },
  {
    name: 'markup around components',
    block: forBlock(`<p>none</p>\n<div>${leaf}</div>\n<Leaf name="F" />`),
    down: ['down:E', 'down:F'],
  },
  { name: 'a block', block: forBlock(`#if (inner) {\n${leaf}\n}`), down: ['down:E'] },
  { name: 'a portal', block: forBlock(`#portal {\n${leaf}\n}`), down: ['down:E'] },
  {
    name: 'a list',
    block: forBlock('#for (x of others by x) {\n<Leaf name=(`x${x}`) />\n}'),
    down: ['down:x1', 'down:x2'],
  },
  { name: 'a component with no markup', block: forBlock('<Bare name="E" />'), down: ['down:E'] },
  {
    name: 'a component of a #repeat',
    block: `#repeat (row of rows.length) {
  ${ROW}
} #else {
  ${leaf}
}`,
    down: ['down:E'],
    // The rows of `#repeat` are named by their index.
    texts: ['row0', 'row0'],
  },
  {
    name: 'a component of a windowed list',
    block: forBlock(leaf, ' window(20, 5)'),
    down: ['down:E'],
  },
];

describe('the fallback of a #for block', () => {
  for (const shape of shapes) {
    for (const rendered of ['server', 'browser']) {
      it(`destroys ${shape.name} that the ${rendered} rendered when rows arrive`, async () => {
        const compiled = prepare(shape.block);
        await start(compiled, rendered === 'server' ? [] : [50]);
        if (rendered === 'browser') {
          await click('clear');
        }
        // Each time that the fallback shows, its components run once and clean up once.
        for (let time = 0; time < 2; time++) {
          const from = log().length;
          // oxlint-disable-next-line no-await-in-loop -- Each step depends on the one before.
          await click('push');
          const ran = since(from);
          expect(ran.filter((entry) => shape.down.includes(entry))).toEqual(shape.down);
          // The fallback goes before the row starts, when the row has its own component.
          const up = ran.findIndex((entry) => entry.startsWith('up:'));
          expect(up).toBeGreaterThan(ran.lastIndexOf(shape.down.at(-1)!));
          // oxlint-disable-next-line no-await-in-loop
          expect(await components(compiled)).toEqual(['Leaf.brm']);
          const text = (shape.texts ?? ['row1', 'row2'])[time];
          expect(document.querySelector('section')!.textContent).toBe(text);
          // oxlint-disable-next-line no-await-in-loop
          await click('clear');
        }
        const from = log().length;
        await click('toggle');
        expect(since(from).toSorted()).toEqual(shape.down.toSorted());
        expect(await components(compiled)).toEqual([]);
        expect(errors).toEqual([]);
      });
    }
  }

  for (const rendered of ['server', 'browser']) {
    it(`keeps no row of a list in a ${rendered} fallback as its own row`, async () => {
      const compiled = prepare(forBlock('#for (x of others by x) {\n<p>{x}</p>\n}'));
      await start(compiled, rendered === 'server' ? [] : [50]);
      if (rendered === 'browser') {
        await click('clear');
      }
      // The write puts the values of the rows of the fallback in the state of the page.
      await click('more');
      await click('clear');
      expect(document.querySelector('section')!.textContent).toBe('123');
      await click('push');
      expect(document.querySelector('section')!.textContent).toBe('row1');
      expect(errors).toEqual([]);
    });
  }

  for (const rendered of ['server', 'browser']) {
    // The fallbacks are in rows of another list, which move before rows arrive. The rows of that
    // list are a block each, with no element around it.
    it(`destroys the ${rendered} fallbacks in rows of a list that moved`, async () => {
      const compiled = prepare(`#for (x of others by x) {
  #for (row of rows by row) {
    <Leaf name=(\`row\${x}_\${row}\`) />
  } #else {
    <Leaf name=(\`E\${x}\`) />
  }
}`);
      await start(compiled, rendered === 'server' ? [] : [50]);
      if (rendered === 'browser') {
        await click('clear');
      }
      await click('reverse');
      expect(document.querySelector('section')!.textContent).toBe('E2E1');
      const from = log().length;
      await click('push');
      // Each list updates by itself, so the order between them is that of their updates.
      const down = since(from).filter((entry) => entry.startsWith('down:'));
      expect(down.toSorted()).toEqual(['down:E1', 'down:E2']);
      expect(document.querySelector('section')!.textContent).toBe('row2_1row1_1');
      expect(await components(compiled)).toEqual(['Leaf.brm', 'Leaf.brm']);
      expect(errors).toEqual([]);
    });
  }

  it('orders the fallback and the rows as #if with #else does', async () => {
    const orders: string[][] = [];
    const blocks = [
      forBlock(leaf),
      `#if (rows.length > 0) {\n<Leaf name="row1" />\n} #else {\n${leaf}\n}`,
    ];
    for (const block of blocks) {
      const compiled = prepare(block);
      // oxlint-disable-next-line no-await-in-loop -- One page at a time.
      await start(compiled, []);
      const from = log().length;
      // oxlint-disable-next-line no-await-in-loop
      await click('push');
      orders.push(since(from));
    }
    expect(orders).toEqual([
      ['down:E', 'up:row1'],
      ['down:E', 'up:row1'],
    ]);
  });

  for (const rendered of ['server', 'browser']) {
    it(`takes a write of a cleanup of a ${rendered} fallback that adds a row`, async () => {
      const compiled = prepare(forBlock('<Leaf name="E" gone=(() => (rows = [...rows, 9])) />'));
      await start(compiled, rendered === 'server' ? [] : [50]);
      if (rendered === 'browser') {
        await click('clear');
      }
      const from = log().length;
      await click('push');
      expect(since(from).toSorted()).toEqual(['down:E', 'up:row1', 'up:row9']);
      expect(document.querySelector('section')!.textContent).toBe('row1row9');
      expect(await components(compiled)).toEqual(['Leaf.brm', 'Leaf.brm']);
      expect(errors).toEqual([]);
    });

    it(`takes a write of a cleanup of a ${rendered} fallback that clears the list`, async () => {
      const compiled = prepare(forBlock('<Leaf name="E" gone=(() => (rows = [])) />'));
      await start(compiled, rendered === 'server' ? [] : [50]);
      if (rendered === 'browser') {
        await click('clear');
      }
      document.querySelector<HTMLElement>('.push')!.click();
      await settle();
      // The write clears the list again, so the fallback shows again, with a new component.
      expect(document.querySelector('section')!.textContent).toBe('E');
      expect(await components(compiled)).toEqual(['Leaf.brm']);
      expect(errors).toEqual([]);
    });

    it(`takes a write of a cleanup of a ${rendered} fallback that closes the outer block`, async () => {
      const compiled = prepare(forBlock('<Leaf name="E" gone=(() => (show = false)) />'));
      await start(compiled, rendered === 'server' ? [] : [50]);
      if (rendered === 'browser') {
        await click('clear');
      }
      const from = log().length;
      await click('push');
      expect(since(from).filter((entry) => entry === 'down:E')).toEqual(['down:E']);
      expect(document.querySelector('section')).toBeNull();
      expect(await components(compiled)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }
});

describe('the fallback of the other blocks', () => {
  for (const [rendered, name] of [
    ['server', 'Leaf'],
    ['browser', 'Leaf'],
    ['server', 'Slow'],
    ['browser', 'Slow'],
  ] as const) {
    // The body of a `#client ('load')` block takes the place of the fallback before the
    // callbacks of the fallback run, so they must not run at all.
    const kind = name === 'Slow' ? 'async callback' : 'callback';
    it(`runs no ${kind} of a ${rendered} #client fallback that left before it`, async () => {
      const compiled = prepare(
        `#client ('load') {\n<b>body</b>\n} #else {\n<${name} name="E" />\n}`,
      );
      await start(compiled, []);
      if (rendered === 'browser') {
        await click('toggle');
        resetGlobals();
        await click('toggle');
      }
      expect(document.querySelector('section')!.textContent).toBe('body');
      expect(log()).toEqual([]);
      expect(await components(compiled)).toEqual([]);
      expect(errors).toEqual([]);
    });
  }

  it('destroys the fallback of a #loading block that the browser rendered', async () => {
    const compiled = prepare(`#loading (data) {\n<b>{data.name}</b>\n} #else {\n${leaf}\n}`);
    await start(compiled, []);
    await click('toggle');
    // A load that nothing has read yet waits for the block that opens.
    await click('reload');
    resetGlobals();
    await click('toggle');
    expect(log()).toEqual(['up:E']);
    for (const load of gate().loads.splice(0)) {
      load.done({ name: 'x' });
    }
    await settle();
    expect(log()).toEqual(['up:E', 'down:E']);
    expect(errors).toEqual([]);
  });

  it('destroys the fallback of a #loading block that loads again', async () => {
    const compiled = prepare(`#loading (data) {\n<b>{data.name}</b>\n} #else {\n${leaf}\n}`);
    await start(compiled, []);
    resetGlobals();
    await click('reload');
    expect(log()).toEqual(['up:E']);
    for (const load of gate().loads.splice(0)) {
      load.done({ name: 'x' });
    }
    await settle();
    expect(log()).toEqual(['up:E', 'down:E']);
    expect(errors).toEqual([]);
  });

  // The script of the stream swaps the markup, and nothing destroys the scopes of the fallback,
  // so its cleanups wait for a block around it to close.
  it.fails('destroys the fallback of a #loading block that the stream replaces', async () => {
    const compiled = prepare(`#loading (data) {\n<b>{data.name}</b>\n} #else {\n${leaf}\n}`);
    resetGlobals();
    page = await open(compiled, { startRows: [] }, { lateChunks: true });
    await settle();
    expect(log()).toEqual(['up:E']);
    await page.stream();
    await settle();
    expect(document.querySelector('section')!.textContent).toBe('v1');
    expect(log()).toEqual(['up:E', 'down:E']);
  });
});
