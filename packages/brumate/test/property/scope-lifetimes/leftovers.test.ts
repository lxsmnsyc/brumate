// @vitest-environment happy-dom
/** What a `#portal` or a `#head` puts outside its place goes with its place, once. */
import { afterAll, afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { errors, open } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle } from '../support/idle.ts';
import { log, prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';

/** A component that inserts its children in an `#if` that the parent drives. */
const host = `<script>
  import { $props } from 'brumate/signals';

  const { open, children } = $props<{ open: boolean; children?: unknown }>();
</script>

<div class="host">
  #if (open) {
    {children}
  }
</div>
`;

function page(body: string): string {
  return `<script>
  import { $props, $signal } from 'brumate/signals';
  import Host from './Host.brm';

  const { start } = $props<{ start: boolean }>();
  let a = $signal(start);
  let target = $signal('#one');
  let count = $signal(0);
</script>

<button class="a" onClick=(() => (a = !a))>a</button>
<button class="move" onClick=(() => (target = target === '#one' ? '#two' : '#one'))>move</button>
<button class="count" onClick=(() => count++)>count</button>
<div id="one"></div>
<div id="two"></div>
${body}
`;
}

const prepared: Prepared[] = [];
let opened: Opened | undefined;

afterAll(() => {
  for (const entry of prepared) {
    releaseFiles(entry);
  }
});

afterEach(() => {
  opened?.stop();
  opened = undefined;
  document.head.innerHTML = '';
  resetGlobals();
});

function prepare(body: string, files: Record<string, string> = {}): Prepared {
  const entry = prepareFiles('leftovers', { 'Page.brm': page(body), 'Host.brm': host, ...files });
  prepared.push(entry);
  return entry;
}

async function click(name: string): Promise<void> {
  document.querySelector<HTMLElement>(`.${name}`)!.click();
  await idle();
}

/** The texts of the elements that portals and heads added. */
function shown(): string {
  const texts: string[] = [];
  for (const element of document.querySelectorAll('.x')) {
    texts.push(element.getAttribute('content') ?? element.textContent!);
  }
  return texts.toSorted().join();
}

const written: [string, string][] = [
  ['a portal', `#portal { <i class="x">p{count}</i> }`],
  // With nothing that changes, the server needs no state for the body.
  ['a portal of static markup', `#portal { <i class="x">p0</i> }`],
  ['a head of static markup', `#head { <meta class="x" name="n" content="p0" /> }`],
  ['a portal with a target', `#portal ("body") { <i class="x">p{count}</i> }`],
  ['a head', `#head { <meta class="x" name="n" content=(\`p\${count}\`) /> }`],
  ['a portal in a portal', `#portal { #portal ("#two") { <i class="x">p{count}</i> } }`],
  [
    'a portal with a target in a portal with a target',
    `#portal (target) { #portal ("#two") { <i class="x">p{count}</i> } }`,
  ],
  [
    'a portal in an offscreen body',
    `#offscreen (true) { #portal ("body") { <i class="x">p{count}</i> } }`,
  ],
];

describe('content that children put elsewhere', { timeout: 30_000 }, () => {
  for (const [name, content] of written) {
    for (const rendered of [true, false]) {
      it(`leaves when the block that inserts ${name} closes, rendered: ${rendered}`, async () => {
        opened = await open(prepare(`<Host open=(a)>${content}</Host>`), { start: rendered });
        await idle();
        const seen = [shown()];
        const clicks = rendered ? ['a', 'a', 'a'] : ['a', 'a', 'a', 'a'];
        for (const name of clicks) {
          await click(name);
          seen.push(shown());
        }
        expect(seen).toEqual(rendered ? ['p0', '', 'p0', ''] : ['', 'p0', '', 'p0', '']);
        expect(errors).toEqual([]);
      });
    }
  }

  it('does not arrive when the block opens and closes in one task', async () => {
    opened = await open(prepare(`<Host open=(a)>#portal ("body") { <i class="x">p</i> }</Host>`), {
      start: false,
    });
    await idle();
    // Once before, so the code is there and the block renders before the second click runs.
    await click('a');
    await click('a');
    const button = document.querySelector<HTMLElement>('.a')!;
    button.click();
    button.click();
    await idle();
    expect(shown()).toBe('');
    await click('a');
    expect(shown()).toBe('p');
    expect(errors).toEqual([]);
  });

  it('stays for the places that stay, when the same children show twice', async () => {
    const two = `<script>
  import { $props } from 'brumate/signals';

  const { open, children } = $props<{ open: boolean; children?: unknown }>();
</script>

<div>{children}</div>
#if (open) {
  <div>{children}</div>
}
`;
    opened = await open(
      prepare(`<Two open=(a)>#portal { <i class="x">p</i> }</Two>`, {
        'Page.brm': page(`<Two open=(a)>#portal { <i class="x">p</i> }</Two>`).replace(
          "import Host from './Host.brm';",
          "import Two from './Two.brm';",
        ),
        'Two.brm': two,
      }),
      { start: false },
    );
    await idle();
    await click('a');
    expect(shown()).toBe('p,p');
    await click('a');
    expect(shown()).toBe('p');
  });

  it('runs the cleanups of each component once, also when its row moved', async () => {
    const leaf = `<script>
  import { $client, $props } from 'brumate/signals';

  const { name } = $props<{ name: number }>();

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`up:\${name}\`);
    return () => log.push(\`down:\${name}\`);
  }, 'load');
</script>

<i class="x">{name}</i>
`;
    const view = `<script>
  import { $signal } from 'brumate/signals';
  import Host from './Host.brm';
  import Leaf from './Leaf.brm';

  let a = $signal(true);
  let rows = $signal([1, 2, 3]);
</script>

<button class="a" onClick=(() => (a = !a))>a</button>
<button class="move" onClick=(() => (rows = [...rows].reverse()))>move</button>
<button class="count" onClick=(() => (rows = rows.slice(1)))>first</button>
#for (row of rows by row) {
  <Host open=(a)>#portal ("body") { <Leaf name=row /> }</Host>
}
`;
    opened = await open(prepare('', { 'Page.brm': view, 'Leaf.brm': leaf }), { start: true });
    await idle();
    expect(shown()).toBe('1,2,3');
    await click('move');
    await click('count');
    expect(shown()).toBe('1,2');
    await click('a');
    expect(shown()).toBe('');
    await click('a');
    expect(shown()).toBe('1,2');
    await click('a');
    const downs = log().filter((entry) => entry.startsWith('down:'));
    expect(downs.toSorted()).toEqual(['down:1', 'down:1', 'down:2', 'down:2', 'down:3']);
  });

  it('keeps one head when a portal moves, and none after the close', async () => {
    const modal = `<script>
  import { $props } from 'brumate/signals';

  const { target, children } = $props<{ target: string; children?: unknown }>();
</script>

#portal (target) {
  <div>{children}</div>
}
`;
    const body = `#if (a) { <Modal target=target>#head { <meta class="x" name="n" content="h" /> }</Modal> }`;
    opened = await open(
      prepare(body, {
        'Page.brm': page(body).replace(
          "import Host from './Host.brm';",
          "import Modal from './Modal.brm';",
        ),
        'Modal.brm': modal,
      }),
      { start: true },
    );
    await idle();
    expect(shown()).toBe('h');
    await click('move');
    expect(shown()).toBe('h');
    await click('move');
    expect(shown()).toBe('h');
    await click('a');
    expect(shown()).toBe('');
  });

  it.each([true, false])(
    'shows the current values of the children of a template that a handler renders, rendered: %s',
    async (rendered) => {
      const view = `<script>
  import { $signal } from 'brumate/signals';
  import Host from './Host.brm';

  let a = $signal(false);
  let count = $signal(0);
  let view = $signal<unknown>(undefined);
</script>

<button class="a" onClick=(() => (a = !a))>a</button>
<button class="count" onClick=(() => count++)>count</button>
<button class="view" onClick=(() => (view = row()))>view</button>
<div class="out">{view}</div>
#template row() {
  <Host open=(a)><b class="x">{count}</b></Host>
}
`;
      opened = await open(prepare('', { 'Page.brm': view }), { start: rendered });
      await idle();
      await click('view');
      await click('a');
      expect(shown()).toBe('0');
      await click('count');
      expect(shown()).toBe('1');
      await click('a');
      await click('a');
      expect(shown()).toBe('1');
    },
  );
});

/** A component that logs its `$client` callback and its cleanup, for a trigger. */
function callback(trigger: string): string {
  return `<script>
  import { $client, $props } from 'brumate/signals';

  const { name } = $props<{ name: string | number }>();

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`up:\${name}\`);
    return () => log.push(\`down:\${name}\`);
  }, '${trigger}');
</script>

<i class="x">{name}</i>
`;
}

/** The names that logged `kind`, sorted. */
function logged(kind: string): string[] {
  const names: string[] = [];
  for (const entry of log()) {
    if (entry.startsWith(`${kind}:`)) {
      names.push(entry.slice(kind.length + 1));
    }
  }
  return names.toSorted();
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

/** Holds the idle callbacks of the page, and returns a function that runs them. */
function holdIdle(): () => void {
  const waiting: (() => void)[] = [];
  vi.stubGlobal('requestIdleCallback', (run: () => void) => waiting.push(run));
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  return () => {
    for (const run of waiting.splice(0)) {
      run();
    }
  };
}

async function scroll(scrolled: { top: number }, top: number): Promise<void> {
  scrolled.top = top;
  window.dispatchEvent(new Event('scroll'));
  await new Promise((done) => setTimeout(done, 50));
  await idle();
}

describe('a row that a windowed list parks before its callbacks run', { timeout: 30_000 }, () => {
  const rows = `<script>
  import { $signal } from 'brumate/signals';
  import Host from './Host.brm';
  import Leaf from './Leaf.brm';

  let a = $signal(true);
  let rows = $signal(Array.from({ length: 40 }, (_, index) => index));
</script>

<Host open=a><b>children</b></Host>
<ul>
#for (row of rows by row) window(30, 1) {
  <li><Leaf name=row /></li>
}
</ul>
`;

  it.each(['idle', 'load'])('runs them when it comes back, for %s', async (trigger) => {
    const scrolled = { top: 0 };
    layOut(scrolled);
    const release = holdIdle();
    const entry = prepare('', { 'Page.brm': rows, 'Leaf.brm': callback(trigger) });
    opened = await open(entry, { start: true });
    await idle();
    await scroll(scrolled, 900);
    release();
    await idle();
    await scroll(scrolled, 0);
    release();
    await idle();
    release();
    await idle();
    const shownRows: string[] = [];
    for (const element of document.querySelectorAll('li .x')) {
      shownRows.push(element.textContent!);
    }
    expect(logged('up')).toEqual(expect.arrayContaining(shownRows.toSorted()));
    expect(errors).toEqual([]);
  });
});

describe('content of a portal that its place removes', { timeout: 30_000 }, () => {
  for (const target of ['', ' ("body")']) {
    for (const rendered of [true, false]) {
      it(`runs its cleanups in the order of the markup, portal${target}, rendered: ${rendered}`, async () => {
        const entry = prepare(
          `<Host open=a><Leaf name="a" />#portal${target} { <Leaf name="p" /> }<Leaf name="z" /></Host>`,
          {
            'Page.brm': page(
              `<Host open=a><Leaf name="a" />#portal${target} { <Leaf name="p" /> }<Leaf name="z" /></Host>`,
            ).replace(
              "import Host from './Host.brm';",
              "import Host from './Host.brm';\n  import Leaf from './Leaf.brm';",
            ),
            'Leaf.brm': callback('load'),
          },
        );
        opened = await open(entry, { start: rendered });
        await idle();
        if (!rendered) {
          await click('a');
        }
        await vi.waitFor(() => expect(logged('up')).toEqual(['a', 'p', 'z']));
        await click('a');
        expect(log().filter((line) => line.startsWith('down:'))).toEqual([
          'down:a',
          'down:p',
          'down:z',
        ]);
      });
    }
  }
});

describe('one portal that two places write', { timeout: 30_000 }, () => {
  const twice = `<script>
  import { $props } from 'brumate/signals';

  const { mode, children } = $props<{ mode: number; children?: unknown }>();
</script>

#key (mode) {
  <div>{children}</div>
}
<p>{mode > 0 ? children : 'none'}</p>
`;

  it.each([true, false])('keeps one content for each place, rendered: %s', async (rendered) => {
    const body = `#if (a) { <Host mode=count>#portal { <i class="x">p</i> }</Host> }`;
    opened = await open(prepare(body, { 'Host.brm': twice }), { start: rendered });
    await idle();
    if (!rendered) {
      await click('a');
    }
    const seen = [shown()];
    for (let step = 0; step < 3; step++) {
      // oxlint-disable-next-line no-await-in-loop -- Each step follows the one before.
      await click('count');
      seen.push(shown());
    }
    expect(seen).toEqual(['p', 'p,p', 'p,p', 'p,p']);
  });

  it.each([true, false])(
    'removes the content of each row that goes, rendered: %s',
    async (rendered) => {
      const rows = `<script>
  import { $signal } from 'brumate/signals';
  import Rows from './Rows.brm';
  import Leaf from './Leaf.brm';

  let a = $signal(true);
</script>

<button class="a" onClick=(() => (a = !a))>a</button>
#if (a) { <Rows>#portal { <Leaf name="p" /> }</Rows> }
`;
      const list = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { children } = $props<{ children?: unknown }>();
  let rows = $signal([1, 2, 3]);
</script>

<button class="drop" onClick=(() => (rows = rows.slice(1)))>drop</button>
#for (row of rows by row) {
  <div>{children}</div>
}
`;
      const entry = prepare('', {
        'Page.brm': rows,
        'Rows.brm': list,
        'Leaf.brm': callback('load'),
      });
      opened = await open(entry, { start: true });
      await idle();
      if (!rendered) {
        await click('a');
        await click('a');
      }
      await vi.waitFor(() => expect(shown()).toBe('p,p,p'));
      await vi.waitFor(() => expect(logged('up').length).toBeGreaterThanOrEqual(3));
      const before = logged('down').length;
      await click('drop');
      expect(shown()).toBe('p,p');
      expect(logged('down')).toHaveLength(before + 1);
      await click('drop');
      await click('drop');
      expect(shown()).toBe('');
    },
  );

  it.each([true, false])(
    'shows again after an offscreen body hides it, rendered: %s',
    async (rendered) => {
      for (const target of ['', ' ("body")']) {
        const body = `<Host open=true>#offscreen (a) { #portal${target} { <i class="x">p</i> } }</Host>`;
        // oxlint-disable-next-line no-await-in-loop -- One page at a time.
        opened = await open(prepare(body), { start: rendered });
        // oxlint-disable-next-line no-await-in-loop
        await idle();
        function visible(): number {
          let count = 0;
          for (const element of document.querySelectorAll<HTMLElement>('.x')) {
            count += element.style.display === 'none' ? 0 : 1;
          }
          return count;
        }
        // oxlint-disable-next-line no-await-in-loop
        await click('a');
        // oxlint-disable-next-line no-await-in-loop
        await click('a');
        const first = rendered ? visible() : 0;
        // oxlint-disable-next-line no-await-in-loop
        await click('a');
        const second = visible();
        // oxlint-disable-next-line no-await-in-loop
        await click('a');
        // oxlint-disable-next-line no-await-in-loop
        await click('a');
        expect([first, second, visible(), document.querySelectorAll('.x').length]).toEqual(
          rendered ? [1, 0, 0, 1] : [0, 1, 1, 1],
        );
        opened.stop();
      }
    },
  );

  it('reads the page no more for each row that goes', async () => {
    const rows = `<script>
  import Rows from './Rows.brm';
</script>

<Rows>#portal { <i class="x">p</i> }</Rows>
`;
    const list = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { children } = $props<{ children?: unknown }>();
  let rows = $signal([1, 2, 3, 4, 5, 6, 7, 8]);
</script>

<button class="clear" onClick=(() => (rows = []))>clear</button>
#for (row of rows by row) {
  <div>{children}</div>
}
`;
    opened = await open(prepare('', { 'Page.brm': rows, 'Rows.brm': list }), { start: true });
    await idle();
    const walks = vi.spyOn(document, 'createTreeWalker');
    await click('clear');
    const whole = walks.mock.calls.filter(([root]) => root === document || root === document.body);
    walks.mockRestore();
    expect(shown()).toBe('');
    expect(whole).toEqual([]);
  });
});
