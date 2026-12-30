// @vitest-environment happy-dom
import { afterAll, afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { errors, open } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle } from '../support/idle.ts';
import { assertProperty } from '../support/run.ts';
import { log, prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';
import { arbitraryPage, closingOrder, pageFiles } from './trees.ts';
import type { Node, PageState } from './trees.ts';
import * as fc from 'fast-check';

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

function prepare(nodes: Node[]): Prepared {
  const entry = prepareFiles('portals', pageFiles(nodes));
  prepared.push(entry);
  return entry;
}

/** The names whose cleanups ran from `start` on, each at its first cleanup. */
function downs(start: number): string[] {
  const names = new Set<string>();
  for (const entry of log().slice(start)) {
    if (entry.startsWith('down:')) {
      names.add(entry.slice('down:'.length));
    }
  }
  return [...names];
}

/** The names of the components that run, by the log. */
function runningNames(): string[] {
  const names = new Set<string>();
  for (const entry of log()) {
    const [kind, name] = entry.split(':') as [string, string];
    if (kind === 'up') {
      names.add(name);
    } else {
      names.delete(name);
    }
  }
  return [...names];
}

/** Clicks a button, and waits until the callbacks of the components that it opens have run. */
async function click(name: string, shown: string[]): Promise<void> {
  document.querySelector<HTMLElement>(`.${name}`)!.click();
  await settle(shown);
}

/** Waits for the page, then until the components that run are those of `shown`. */
async function settle(shown: string[]): Promise<void> {
  const deadline = Date.now() + 3000;
  const want = shown.toSorted().join();
  let running = '';
  do {
    // oxlint-disable-next-line no-await-in-loop -- Waits for the page.
    await idle();
    running = runningNames().toSorted().join();
  } while (running !== want && Date.now() < deadline);
  expect(running, 'the components that run').toBe(want);
}

interface Steps {
  /** True for a block that the server rendered open, false for one that the browser opens. */
  rendered: boolean;
  start: PageState;
  /** The buttons to click while the block is open. */
  clicks: ('inner' | 'reverse' | 'move' | 'count')[];
}

/** Checks that the head of the document holds one element for each `#head` that shows. */
function expectHeads(nodes: Node[], state: PageState): void {
  const heads: number[] = [];
  closingOrder(nodes, state, [], heads);
  expect(document.querySelectorAll('meta[name="held"]'), 'the heads').toHaveLength(heads.length);
}

/**
 * Opens the page, runs the clicks, and closes the block. It checks the order of the cleanups of
 * each portal that moves to another target, and of the block that closes.
 */
async function expectOrder(compiled: Prepared, nodes: Node[], steps: Steps): Promise<void> {
  const state = { inner: steps.start.inner, rows: [...steps.start.rows] };
  let count = 0;
  resetGlobals();
  page = await open(compiled, {
    startShow: steps.rendered,
    startInner: state.inner,
    startRows: state.rows,
  });
  let shown = steps.rendered ? closingOrder(nodes, state) : [];
  await settle(shown);
  if (!steps.rendered) {
    shown = closingOrder(nodes, state);
    await click('toggle', shown);
  }
  for (const name of steps.clicks) {
    const moving: string[][] = [];
    // The hosts that the step closes run the cleanups of what they hold in the order of the markup.
    const closing: string[][] = [];
    if (name === 'inner' && state.inner) {
      closingOrder(nodes, state, [], [], closing);
    }
    if (name === 'inner') {
      state.inner = !state.inner;
    } else if (name === 'reverse') {
      state.rows = state.rows.toReversed();
    } else if (name === 'count') {
      count++;
    }
    shown = closingOrder(nodes, state, moving);
    const start = log().length;
    // oxlint-disable-next-line no-await-in-loop -- Each step depends on the page after the one before.
    await click(name, shown);
    // The portals move one after another, so each is checked by itself. Only a move fills
    // `moving` with portals that close.
    const ran = downs(start);
    const got: string[][] = [];
    const want = name === 'move' ? moving : [];
    for (const names of want) {
      got.push(ran.filter((down) => names.includes(down)));
    }
    expect(got, 'the portals that move').toEqual(want);
    const hosted: string[][] = [];
    for (const names of closing) {
      hosted.push(ran.filter((down) => names.includes(down)));
    }
    expect(hosted, 'the hosts that close').toEqual(closing);
    // A move keeps the scopes of the page, so its signals still update what shows.
    const values: string[] = [];
    for (const value of document.querySelectorAll('.value')) {
      values.push(value.textContent!);
    }
    expect(values, 'the count').toEqual(values.map(() => `${count}`));
    expect(errors).toEqual([]);
    expectHeads(nodes, state);
  }
  const start = log().length;
  await click('toggle', []);
  expect(downs(start), 'the block closes').toEqual(shown);
  expect(document.querySelectorAll('meta[name="held"]'), 'the heads').toHaveLength(0);
  expect(errors).toEqual([]);
  page.stop();
  page = undefined;
}

const leaf: Node = { kind: 'leaf' };

function box(...children: Node[]): Node {
  return { kind: 'box', children };
}

function modal(...children: Node[]): Node {
  return { kind: 'modal', children };
}

function host(...children: Node[]): Node {
  return { kind: 'host', children };
}

function portal(moves: boolean, ...children: Node[]): Node {
  return { kind: 'portal', moves, children };
}

const cases: [string, Node[], Steps['clicks']][] = [
  ['a portal in the children of a component', [box(portal(true, leaf))], []],
  ['nested components in a portal', [portal(true, box(box(leaf)))], []],
  ['nested components in a portal that moves', [portal(true, box(box(leaf)))], ['move']],
  ['a portal between siblings', [leaf, portal(false, leaf), leaf], []],
  ['a portal with a target between siblings', [leaf, portal(true, leaf), leaf], ['move']],
  ['a portal in children that a block inserts', [host(portal(false, leaf))], ['inner', 'inner']],
  [
    'a portal with a target in children that a block inserts',
    [host(portal(true, leaf))],
    ['inner', 'move', 'inner', 'inner'],
  ],
  [
    'a portal between siblings in children that a block inserts',
    [host(leaf, portal(false, leaf), leaf)],
    ['inner', 'inner', 'inner'],
  ],
  [
    'a portal with a target between siblings in children that a block inserts',
    [host(leaf, portal(true, leaf), leaf)],
    ['inner', 'move', 'inner', 'inner'],
  ],
  [
    'a value in a portal at the end of children that a block inserts',
    [host(leaf, portal(false, { kind: 'text' }))],
    ['count', 'inner', 'count', 'inner'],
  ],
  [
    'a head in children that a block inserts',
    [host({ kind: 'head' }, leaf)],
    ['inner', 'inner', 'inner'],
  ],
  [
    'a head in the children of a modal that moves',
    [modal({ kind: 'head' }, leaf)],
    ['move', 'move'],
  ],
  [
    'a modal that moves with a value of the page in it',
    [modal({ kind: 'text' }, leaf)],
    ['count', 'move', 'count'],
  ],
  [
    'a component with a modal in its children, which holds a value of the page',
    [box(modal({ kind: 'text' }, box(leaf)))],
    ['count', 'move', 'count'],
  ],
  [
    'a portal between a block and a component that open again',
    [{ kind: 'if', children: [leaf] }, portal(false, leaf), leaf],
    ['inner', 'inner'],
  ],
];

describe('cleanups of what a portal holds', { timeout: 60_000 }, () => {
  for (const [name, nodes, clicks] of cases) {
    for (const rendered of [true, false]) {
      // oxlint-disable-next-line vitest/expect-expect -- `expectOrder` asserts.
      it(`closes ${name}, rendered: ${rendered}`, async () => {
        await expectOrder(prepare(nodes), nodes, {
          rendered,
          start: { inner: true, rows: [1, 2] },
          clicks,
        });
      });
    }
  }

  // website/docs/effects.md: cleanups run children first, siblings in the order of the markup.
  // oxlint-disable-next-line vitest/expect-expect -- `expectOrder` asserts.
  it('runs the cleanups of any page children first, siblings in the order of the markup', async () => {
    const scenario = fc.record({
      nodes: arbitraryPage(),
      steps: fc.record({
        rendered: fc.boolean(),
        start: fc.record({
          inner: fc.boolean(),
          rows: fc.uniqueArray(fc.integer({ min: 0, max: 5 }), { maxLength: 3 }),
        }),
        clicks: fc.array(
          fc.constantFrom<Steps['clicks'][number]>('inner', 'reverse', 'move', 'count'),
          {
            maxLength: 6,
          },
        ),
      }),
    });
    await assertProperty(scenario, async ({ nodes, steps }) => {
      await expectOrder(prepare(nodes), nodes, steps);
    });
  }, 300_000);
});

describe('a portal that moves', () => {
  it('shows the current value of its children in a block the browser opened', async () => {
    page = await open(prepare([modal({ kind: 'text' })]), {
      startShow: false,
      startInner: true,
      startRows: [],
    });
    await click('toggle', ['n0']);
    await click('count', ['n0']);
    await click('move', ['n0']);
    expect(document.querySelector('.value')!.textContent).toBe('1');
  });

  it('shows the current #if of its children in a block the browser opened', async () => {
    const nodes = [modal({ kind: 'if', children: [leaf] })];
    page = await open(prepare(nodes), { startShow: false, startInner: true, startRows: [] });
    await click('toggle', ['n0', 'n2']);
    await click('inner', ['n0']);
    await click('move', ['n0']);
    expect(document.querySelectorAll('i')).toHaveLength(0);
    await click('inner', ['n0', 'n2']);
    await click('move', ['n0', 'n2']);
    expect(document.querySelectorAll('i')).toHaveLength(1);
  });

  it('shows its children when the page has a name such as their export', async () => {
    const files = pageFiles([modal({ kind: 'text' })]);
    files['Page.brm'] = files['Page.brm']!.replace('let count', 'let n0')
      .replace('count++', 'n0++')
      .replace('{count}', '{n0}');
    const entry = prepareFiles('named', files);
    prepared.push(entry);
    page = await open(entry, { startShow: false, startInner: true, startRows: [] });
    await click('toggle', ['n0']);
    await click('count', ['n0']);
    await click('move', ['n0']);
    expect(document.querySelector('.value')!.textContent).toBe('1');
    expect(errors).toEqual([]);
  });

  it('adds a portal in its children once', async () => {
    page = await open(prepare([modal(portal(false, leaf))]), {
      startShow: true,
      startInner: true,
      startRows: [],
    });
    await settle(['n0', 'n2']);
    await click('move', ['n0', 'n2']);
    expect(document.querySelectorAll('i')).toHaveLength(1);
  });
});

/**
 * A page with a windowed list, between two components, in a block that the button closes. Each
 * row nests components and writes a portal. Other buttons change what the list read, and close
 * the block in the same handler.
 */
function windowedFiles(): Record<string, string> {
  const files = pageFiles([]);
  const list = `<button class="pop" onClick=(() => { const all = rows; all.pop(); show = false; })>Pop</button>
<button class="splice" onClick=(() => { const all = rows; all.splice(0, 5); show = false; })>Splice</button>
<button class="version" onClick=(() => { version = 1; show = false; })>Version</button>
#if (show) {
<Leaf name="head" />
<ul>
#for (row of rows by row.valueOf() + version) window(30, 4) {
  <li><Box name=(\`outer\${row}\`)><Box name=(\`box\${row}\`)><Leaf name=(\`leaf\${row}\`) />#portal { <Leaf name=(\`far\${row}\`) /> }</Box><Leaf name=(\`next\${row}\`) /></Box></li>
}
</ul>
<Leaf name="tail" />
}`;
  files['Page.brm'] = files['Page.brm']!.replace('#if (show) {\n}', list).replace(
    'let count = $signal(0);',
    'let count = $signal(0);\n  let version = $signal(0);',
  );
  return files;
}

/** Lays out the spacers of a windowed list in a page that is 60 pixels tall and `scrolled` down. */
function layOut(scrolled: { top: number }): void {
  const original = Element.prototype.getBoundingClientRect;
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect');
  rect.mockImplementation(function (this: Element) {
    return this.hasAttribute('data-window')
      ? ({ top: -scrolled.top, bottom: -scrolled.top, height: 0 } as DOMRect)
      : original.call(this);
  });
  Object.defineProperty(document.documentElement, 'clientHeight', {
    get: () => 60,
    configurable: true,
  });
  onTestFinished(() => {
    rect.mockRestore();
    delete (document.documentElement as { clientHeight?: number }).clientHeight;
  });
}

describe('cleanups of rows that a windowed list holds out of view', () => {
  it.each([
    ['the block closes', 'toggle', false],
    ['the block closes, the rows reversed', 'toggle', true],
    // The close does not read the array or the key again, which can have changed since the draw.
    ['the handler that closes first pops the array', 'pop', false],
    ['the handler that closes first splices the array', 'splice', false],
    ['the handler that closes first changes what the key reads', 'version', false],
  ])('runs them in the order of the list when %s', async (_when, button, reversed) => {
    const scrolled = { top: 0 };
    layOut(scrolled);
    const entry = prepareFiles('windowed', windowedFiles());
    prepared.push(entry);
    let rows = Array.from({ length: 20 }, (_, index) => index);
    page = await open(entry, { startShow: true, startInner: true, startRows: [...rows] });
    await idle();
    /** Scrolls the page, and waits for the rows of that place. */
    async function scrollTo(top: number): Promise<void> {
      scrolled.top = top;
      globalThis.dispatchEvent(new Event('scroll'));
      const first = rows[Math.max(0, Math.floor(top / 30) - 3)]!;
      await expect.poll(() => document.querySelector('ul li i')!.textContent).toBe(`leaf${first}`);
      await idle();
    }
    // Rows show at the start, at the end and in the middle, so rows out of view are on both
    // sides of the window.
    await scrollTo(300);
    await scrollTo(150);
    if (reversed) {
      rows = rows.toReversed();
      document.querySelector<HTMLElement>('.reverse')!.click();
      await scrollTo(150);
    }
    const running = new Set(runningNames());
    const want = ['head'];
    for (const row of rows) {
      for (const name of ['leaf', 'far', 'box', 'next', 'outer']) {
        if (running.has(`${name}${row}`)) {
          want.push(`${name}${row}`);
        }
      }
    }
    want.push('tail');
    expect(want.length).toBeGreaterThan(40);
    const start = log().length;
    await click(button, []);
    expect(downs(start)).toEqual(want);
    expect(errors).toEqual([]);
  });
});
