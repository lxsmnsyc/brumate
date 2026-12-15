// @vitest-environment happy-dom
/* oxlint-disable no-await-in-loop -- The steps of a case run in order, and each waits for the page. */
/**
 * A page resumed from the server and a page rendered in the browser agree (RES-06, RES-07).
 *
 * The same generated component renders twice: on the server with its props and then resumed, and
 * in the browser, inside a page that shows it after a click, with the same props. Both show the
 * same markup and hold the same slot values, and every click of a sequence gives the same markup
 * from both. The differences that the repo knows are in `test/differential/data.ts`; the
 * generated components use no feature of its table (no refs, `#defer`, `#loading` or `await`).
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { assertProperty } from '../support/run.ts';
import { arbitraryComponent, printComponent, propValues } from '../support/source.ts';
import { arbitraryHostileString } from './values.ts';
import type { ComponentSpec } from '../support/source.ts';
import { click, open, pause, prepare, release, settleTo } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';

/** The time that a property may take. */
const long = 3_600_000;

/** The runs of a property that compiles two pages for each case. `FC_RUNS` above this is capped. */
function pageRuns(cap: number): number {
  const wanted = Number(process.env.FC_RUNS ?? 100);
  return Math.min(Number.isInteger(wanted) ? wanted : 100, cap);
}

/** A page that shows the component after a click, with the props of the generated page. */
function wrapper(props: Record<string, unknown>): string {
  const attributes = Object.entries(props)
    .map(([name, value]) => `${name}=(${JSON.stringify(value)})`)
    .join(' ');
  return [
    '<script>',
    "  import { $signal } from 'brumate/signals';",
    "  import Inner from './Inner.brm';",
    '  let on = $signal(false);',
    '</script>',
    '<button class="diff-open" onClick=(() => (on = true))>Open</button>',
    '<div class="diff-host">',
    '  #if (on) {',
    `    <Inner ${attributes} />`,
    '  }',
    '</div>',
    '',
  ].join('\n');
}

/**
 * The markup that the user sees: no comments, scripts or `b-` attributes, attributes in order, and
 * the generated IDs renamed by where they first appear.
 */
function markup(unwrap: boolean): string {
  const copy = document.body.cloneNode(true) as HTMLElement;
  for (const node of copy.querySelectorAll('script, style')) {
    node.remove();
  }
  if (unwrap) {
    copy.querySelector('.diff-open')?.remove();
    const host = copy.querySelector('.diff-host');
    host?.replaceWith(...Array.from(host.childNodes));
  }
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_ALL);
  const comments: Node[] = [];
  const elements: Element[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.COMMENT_NODE) {
      comments.push(node);
    } else if (node.nodeType === Node.ELEMENT_NODE) {
      elements.push(node as Element);
    }
  }
  for (const comment of comments) {
    comment.parentNode!.removeChild(comment);
  }
  for (const element of elements) {
    const kept: [string, string][] = [];
    for (const name of element.getAttributeNames()) {
      if (!name.startsWith('b-')) {
        kept.push([name, element.getAttribute(name)!]);
      }
      element.removeAttribute(name);
    }
    kept.sort((a, b) => (a[0] < b[0] ? -1 : 1));
    for (const [name, value] of kept) {
      element.setAttribute(name, value);
    }
  }
  copy.normalize();
  return copy.innerHTML.replace(/></g, '>\n<');
}

/** The slot values of the scopes under the root of a component, sorted, without empty scopes. */
async function slotsOf(rootId: string): Promise<string[]> {
  const { scopes } = await import('../../../src/runtime/client/state.ts');
  const all = [...scopes.values()];
  const root = all.find((scope) => scope.m === rootId);
  if (!root) {
    return [];
  }
  const result: string[] = [];
  for (const scope of all) {
    let inside = false;
    for (let at: typeof scope | undefined = scope; at; at = at.p) {
      inside ||= at === root;
    }
    if (inside && scope.s.length > 0) {
      const text = JSON.stringify(scope.s, (_key, value) =>
        typeof value === 'function' ? '[function]' : value,
      );
      // The module names differ, since the two pages hold the component in files of their own.
      result.push(`${scope.m ? 'root' : scope.k}: ${text}`);
    }
  }
  return result.toSorted();
}

/** Waits until the markup of the page stops changing for a few frames. */
async function settle(): Promise<void> {
  let last = '';
  let still = 0;
  for (let tick = 0; tick < 300 && still < 4; tick++) {
    // oxlint-disable-next-line no-await-in-loop -- Waits for the page to stop changing.
    await pause(5);
    const now = document.body.innerHTML;
    still = now === last ? still + 1 : 0;
    last = now;
  }
}

/** Clicks a button and waits for the page to answer: the markup changes, then stays. */
async function clickAndSettle(selector: string): Promise<void> {
  const before = document.body.innerHTML;
  const button = document.querySelector<HTMLElement>(selector);
  if (button === null) {
    throw new Error(`No element for ${selector}`);
  }
  button.click();
  for (let tick = 0; tick < 400 && document.body.innerHTML === before; tick++) {
    // oxlint-disable-next-line no-await-in-loop -- Waits for the handler to load and run.
    await pause(5);
  }
  await settle();
}

/** The buttons of a spec that a step may click. */
function buttonsOf(spec: ComponentSpec): string[] {
  return [
    ...spec.states.map((state) => `.inc-${state.name}`),
    ...spec.lists.map((list) => `.add-${list.name}`),
  ];
}

const pages: { resumed?: Prepared; browser?: Prepared } = {};
let opened: Opened | undefined;

/** Stops the open page. A function, so the type of `opened` stays after the call. */
function closeOpened(): void {
  opened?.stop();
  opened = undefined;
}

afterEach(() => {
  opened?.stop();
  opened = undefined;
  if (pages.resumed) {
    release(pages.resumed);
  }
  if (pages.browser) {
    release(pages.browser);
  }
  pages.resumed = undefined;
  pages.browser = undefined;
  delete (globalThis as { propertyLog?: unknown }).propertyLog;
});

function idOf(prepared: Prepared, filename: string): string {
  for (const [id, name] of prepared.ids) {
    if (name === filename) {
      return id;
    }
  }
  throw new Error(`No page ${filename}`);
}

/** What the user sees of a page, and its slot values, from one of the two starts. */
interface Seen {
  markup: string;
  slots: string[];
}

async function seen(unwrap: boolean, rootId: string): Promise<Seen> {
  return { markup: markup(unwrap), slots: await slotsOf(rootId) };
}

/** The start of a case with no slots: the core starts with the first event, so a page that has had none holds no scopes. */
function same(list: Seen[]): unknown[] {
  return list.map((entry, index) => ({
    markup: entry.markup,
    slots: index === 0 ? [] : entry.slots,
  }));
}

/** Opens the page rendered by the server and resumed. */
async function startResumed(prepared: Prepared, props: Record<string, unknown>): Promise<void> {
  opened = await open(prepared, props);
  await settle();
}

/** Opens the page that renders the component in the browser, after a click on its toggle. */
async function startBrowser(prepared: Prepared): Promise<void> {
  opened = await open(prepared, {});
  await settle();
  await clickAndSettle('.diff-open');
}

/** The sequence of clicks of a case: each step is a place in the list of the buttons of the spec. */
const arbitraryCase = fc.record({
  spec: arbitraryComponent(),
  steps: fc.array(fc.nat(20), { minLength: 1, maxLength: 5 }),
});

describe('resume against render', () => {
  it(
    'RES-06, RES-07: a resumed page and a browser rendered page show the same markup and slots, after any clicks',
    async () => {
      await assertProperty(
        arbitraryCase,
        async ({ spec, steps }) => {
          const props = propValues(spec);
          const source = printComponent(spec);
          pages.resumed = prepare('resumed', source);
          pages.browser = prepare('browser', wrapper(props), { 'Inner.brm': source });
          const resumedId = idOf(pages.resumed, 'Page.brm');
          const browserId = idOf(pages.browser, 'Inner.brm');
          const buttons = buttonsOf(spec);

          // The start: the markup and the slots are the same.
          await startResumed(pages.resumed, props);
          const fromServer: Seen[] = [await seen(false, resumedId)];
          for (const step of steps) {
            await clickAndSettle(buttons[step % buttons.length]!);
            fromServer.push(await seen(false, resumedId));
          }
          closeOpened();

          await startBrowser(pages.browser);
          const fromBrowser: Seen[] = [await seen(true, browserId)];
          for (const step of steps) {
            await clickAndSettle(buttons[step % buttons.length]!);
            fromBrowser.push(await seen(true, browserId));
          }
          closeOpened();

          expect(same(fromBrowser)).toEqual(same(fromServer));
          release(pages.resumed);
          release(pages.browser);
          pages.resumed = undefined;
          pages.browser = undefined;
        },
        { runs: pageRuns(25) },
      );
    },
    long,
  );

  it(
    'RES-06, RES-07: strings of the props show the same in both pages, whatever they hold',
    async () => {
      // happy-dom keeps a lone surrogate, a NUL and a CR, which the encoding and the parser of a
      // real browser change. `pnpm e2e` is the place for those.
      const text = arbitraryHostileString().filter((value) => value.length > 0);
      const words = fc.uniqueArray(text, { minLength: 1, maxLength: 4 });
      await assertProperty(
        fc.record({ words, steps: fc.array(fc.constant('.inc'), { maxLength: 2 }) }),
        async ({ words: list, steps }) => {
          const props = { words: list };
          pages.resumed = prepare('words', wordsSource);
          pages.browser = prepare('wordsBrowser', wrapper(props), { 'Inner.brm': wordsSource });
          const resumedId = idOf(pages.resumed, 'Page.brm');
          const browserId = idOf(pages.browser, 'Inner.brm');

          await startResumed(pages.resumed, props);
          const fromServer: Seen[] = [await seen(false, resumedId)];
          for (const step of steps) {
            await clickAndSettle(step);
            fromServer.push(await seen(false, resumedId));
          }
          closeOpened();

          await startBrowser(pages.browser);
          const fromBrowser: Seen[] = [await seen(true, browserId)];
          for (const step of steps) {
            await clickAndSettle(step);
            fromBrowser.push(await seen(true, browserId));
          }
          closeOpened();

          expect(same(fromBrowser)).toEqual(same(fromServer));
        },
        { runs: pageRuns(25) },
      );
    },
    long,
  );
  it(
    'RES-08: a body that streams in after writes shows the current values and runs no effect',
    async () => {
      await assertProperty(
        fc.integer({ min: 0, max: 4 }),
        async (incs) => {
          delete (globalThis as { propertyLog?: unknown }).propertyLog;
          pages.resumed = prepare('late', lateSource);
          opened = await open(pages.resumed, {}, { lateChunks: true });
          expect(body()).toBe('loading');
          for (let step = 0; step < incs; step++) {
            click('.inc');
            // The handler loads with the first click, so the effect runs when it has.
            // oxlint-disable-next-line no-await-in-loop -- Each click waits for its effect.
            await settleTo(() => String(runs()), String(step + 1));
          }
          expect(runs()).toBe(incs);
          await opened.stream();
          await settleTo(body, `v1:${incs}`);
          expect(body()).toBe(`v1:${incs}`);
          // The records of the body wrote no value and ran no effect.
          await pause(20);
          expect(runs()).toBe(incs);
          opened.stop();
          opened = undefined;
          release(pages.resumed);
          pages.resumed = undefined;
        },
        { runs: pageRuns(12) },
      );
    },
    long,
  );
});

/** What the block shows: the body, or the fallback. */
function body(): string {
  return (
    document.querySelector('.user')?.textContent ??
    document.querySelector('.fallback')?.textContent ??
    ''
  );
}

/** How many times the effect of the page ran. */
function runs(): number {
  return (globalThis as { propertyLog?: number[] }).propertyLog?.length ?? 0;
}

/** A body that streams in late, and an effect that reads the counter that the body shows. */
const lateSource = `<script>
  import { $effect, $memo, $signal } from 'brumate/signals';
  import { load } from './gate.ts';

  let n = $signal(0);
  const user = $memo(load(1));
  $effect(() => {
    ((globalThis as any).propertyLog ??= []).push(n);
  });
</script>

<button class="inc" onClick=(() => n++)>Inc</button>
<main>
  #loading (user) {
    <p class="user">{user.name}:{n}</p>
  } #else {
    <p class="fallback">loading</p>
  }
</main>
`;

/** A component whose props are strings, which the server prints in text and in an attribute. */
const wordsSource = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { words } = $props<{ words: string[] }>();
  let n = $signal(0);
</script>

<button class="inc" onClick=(() => n++)>{n}</button>
<p class="first" title=(words[0])>{words[0]}</p>
<ul>
  #for (word of words by word) {
    <li title=(word)>{word} {n}</li>
  }
</ul>
`;
