// @vitest-environment happy-dom
/**
 * Children whose last child is a block, which a component removes and inserts again. They show
 * the values of the time of the insert.
 */
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { errors, open } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import { idle } from '../support/idle.ts';
import { prepareFiles, releaseFiles, resetGlobals } from './async-pages.ts';

/** A component that inserts its children when its button opens it. */
const host = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { children } = $props<{ children?: unknown }>();
  let open = $signal(false);
</script>

<button class="open" onClick=(() => (open = !open))>Open</button>
#if (open) {
  <div class="host">{children}</div>
}
`;

const page = `<script>
  import { $props, $signal } from 'brumate/signals';
  import Inner from './Inner.brm';

  const { startShow } = $props<{ startShow: boolean }>();
  let show = $signal(startShow);
</script>

<button class="toggle" onClick=(() => (show = !show))>Show</button>
#if (show) {
  <Inner />
}
`;

/** The element that shows the value. */
const value = '<i class="v">{count}</i>';

/**
 * Each kind of block, with the value in its last body. A `#defer` in such children is the error
 * BRM217, so it has no case here.
 */
const blocks: [string, string][] = [
  ['#if', `#if (count >= 0) { ${value} }`],
  ['#if with #else', `#if (no) { <s>no</s> } #else { ${value} }`],
  ['#for', `#for (n of [1]) { ${value} }`],
  ['#for with #else', `#for (n of none) { <s>{n}</s> } #else { ${value} }`],
  ['#repeat', `#repeat (1) { ${value} }`],
  ['#switch', `#switch { #case (no) { <s>no</s> } #default { ${value} } }`],
  ['#key', `#key (no) { ${value} }`],
  ['#try', `#try { ${value} } #catch { <s>failed</s> }`],
  ['#try, the #catch body', `#try { <s>{(null as any).text}</s> } #catch { ${value} }`],
  ['#loading', `#loading { ${value} } #else { <s>wait</s> }`],
  ['#client', `#client ('load') { ${value} }`],
  ['#portal', `#portal { ${value} }`],
  ['#portal with a target', `#portal (document.body) { ${value} }`],
  ['#head', '#head { <meta class="v" name="probe" content=`${count}` /> }'],
  ['#offscreen', `#offscreen (!no) { ${value} }`],
  ['#portal in a #key', `#key (no) { #portal { ${value} } }`],
];

/** The component with the children, in a component tag or a dynamic tag. */
function inner(children: string, dynamic: boolean, extra = '', script = ''): string {
  const tag = dynamic ? '<{Tag}>' : '<Host>';
  return `<script>
  import { $signal } from 'brumate/signals';
  import Host from './Host.brm';
${script}
  const Tag = Host;
  const no = false;
  const none: number[] = [];
  let count = $signal(0);
</script>

<button class="change" onClick=(() => count++)>{count}</button>
${tag}<b>first</b> ${children}${dynamic ? '</>' : '</Host>'}
${extra}`;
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
  resetGlobals();
  document.head.innerHTML = '';
});

/** Clicks a button, and waits for the page. */
async function click(name: string): Promise<void> {
  document.querySelector<HTMLElement>(`.${name}`)!.click();
  await idle();
}

/** The values that the page shows. */
function shown(): string[] {
  const found: string[] = [];
  for (const element of document.querySelectorAll('.v')) {
    found.push(element.getAttribute('content') ?? element.textContent!);
  }
  return found;
}

/** Renders the page and shows the component, from the server or in the browser. */
async function openPage(source: string, rendered: boolean): Promise<void> {
  const entry = prepareFiles('blocks', {
    'Page.brm': page,
    'Host.brm': host,
    'Inner.brm': source,
    'Label.brm': '<s>A</s>\n',
  });
  prepared.push(entry);
  opened = await open(entry, { startShow: rendered });
  await idle();
  if (!rendered) {
    await click('toggle');
  }
}

/** Opens the children, closes them, changes the value and opens them again. */
async function expectCurrent(source: string, rendered: boolean): Promise<void> {
  await openPage(source, rendered);
  await click('open');
  expect(shown()).toContain('0');
  await click('open');
  await click('change');
  await click('open');
  // A `#head` can keep the element of an earlier insert, so the test reads the last one.
  expect(shown().at(-1)).toBe('1');
  expect(errors).toEqual([]);
}

describe('children that end in a block', { timeout: 30_000 }, () => {
  for (const [name, children] of blocks) {
    for (const dynamic of [false, true]) {
      for (const rendered of [true, false]) {
        const tag = dynamic ? 'a dynamic tag' : 'a component';
        const from = rendered ? 'the server' : 'the browser';
        // oxlint-disable-next-line vitest/expect-expect -- `expectCurrent` asserts.
        it(`show the current value: ${name}, ${tag}, from ${from}`, async () => {
          await expectCurrent(inner(children, dynamic), rendered);
        });
      }
    }
  }
});

/** A template that reads a constant, which the page state does not hold. */
const row = '#template row() {\n  <s class="row">{a}</s>\n}';

/** Names that the last block of children reads, other than a signal. */
const names: [string, string, string, string][] = [
  ['a template that reads a const', '{row()}', "  const a = 'A';", row],
  ['a function', '{read()}', "  function read() {\n    return 'A';\n  }", ''],
  ['an imported component', '<Label />', "  import Label from './Label.brm';", ''],
];

describe('children whose last block reads a name', { timeout: 30_000 }, () => {
  for (const [name, read, script, extra] of names) {
    for (const block of ['#key (no)', '#portal']) {
      // oxlint-disable-next-line vitest/expect-expect -- `expectShown` asserts.
      it(`render again in the browser: ${name} in ${block}`, async () => {
        const children = `<em>{count}</em> ${block} { <u class="name">${read}</u> }`;
        await openPage(inner(children, false, extra, script), false);
        await click('open');
        await click('open');
        await click('open');
        expect(document.querySelector('.name')?.textContent).toBe('A');
        expect(errors).toEqual([]);
      });
    }
  }

  for (const rendered of [true, false]) {
    // The export of a server page ends before this `#portal`: the browser does not have `a` already.
    it(`show a name of the module script, rendered: ${rendered}`, { fails: rendered }, async () => {
      const source = `<script module>\n  const a = 'A';\n</script>\n${inner(
        '#portal { <i class="v">{a}{count}</i> }',
        false,
      )}`;
      await openPage(source, rendered);
      await click('open');
      await click('open');
      await click('change');
      await click('open');
      expect(shown()).toEqual(['A1']);
      expect(errors).toEqual([]);
    });

    // The state of a server page does not hold the item, which only the `#portal` reads.
    it(
      `show the items of a list around the component, rendered: ${rendered}`,
      { fails: rendered },
      async () => {
        const source = inner('', false).replace(
          /<Host>.*<\/Host>/,
          '#for (item of ["x"]) { <Host><b>first</b> #portal { <i class="v">{item}{count}</i> }</Host> }',
        );
        await openPage(source, rendered);
        await click('open');
        await click('open');
        await click('change');
        await click('open');
        expect(shown()).toEqual(['x1']);
        expect(errors).toEqual([]);
      },
    );

    it(`sets the ref of an element, rendered: ${rendered}`, async () => {
      const source = inner(
        '#portal { <i class="v" ref=$bind(element)>{count}</i> }',
        false,
        '',
        "  import { $signal as cell } from 'brumate/signals';\n  let element = cell<Element | null>(null);",
      );
      await openPage(source, rendered);
      await click('open');
      await click('open');
      await click('change');
      await click('open');
      expect(shown()).toEqual(['1']);
      expect(errors).toEqual([]);
    });
  }
});

/** A component that inserts its children in a block that a prop drives. */
const driven = `<script>
  import { $props } from 'brumate/signals';

  const { open, children } = $props<{ open: boolean; children?: unknown }>();
</script>

#if (open) {
  {children}
}
`;

/** Children that end in a portal with a value of the page, after a component. */
const around = `<script>
  import { $signal } from 'brumate/signals';
  import Driven from './Driven.brm';
  import Label from './Label.brm';

  let inner = $signal(true);
  let count = $signal(0);
</script>

<button class="inner" onClick=(() => (inner = !inner))>Inner</button>
<button class="change" onClick=(() => count++)>{count}</button>
<Driven open=(inner)><Label /> #portal { <p class="v">{count}</p> }</Driven>
`;

describe('a portal that ends the children of a block that closes', { timeout: 30_000 }, () => {
  for (const rendered of [true, false]) {
    it(`shows the current value when the block opens again, rendered: ${rendered}`, async () => {
      const entry = prepareFiles('driven', {
        'Page.brm': page,
        'Inner.brm': around,
        'Driven.brm': driven,
        'Label.brm': '<s>A</s>\n',
      });
      prepared.push(entry);
      opened = await open(entry, { startShow: rendered });
      await idle();
      if (!rendered) {
        await click('toggle');
      }
      await click('change');
      await click('inner');
      await click('change');
      await click('inner');
      // The portal of the first insert can stay in the page, so the test reads the last one.
      expect(shown().at(-1)).toBe('2');
      expect(errors).toEqual([]);
    });
  }
});
