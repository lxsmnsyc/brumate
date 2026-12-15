// @vitest-environment happy-dom
/**
 * The HTML that the server sends (RES-03).
 *
 * A page puts strings of the app in its state, text, attributes, `#head` title, a `#loading` body
 * that streams in late and a `#defer` answer. Whatever the strings hold, no script of the output
 * holds `</script`, `<!--` or `<script`, and the document has the same elements as the one of the
 * same page with plain strings: a string cannot end a script, open a comment or add an element
 * (website/docs/page-format.md, "Attributes of records", and the state script of `stateScript`).
 */
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { handleRoute } from '../../../src/runtime/server.ts';
import { assertProperty } from '../support/run.ts';
import { prepare, release } from '../block-machines/harness.ts';
import type { Prepared } from '../block-machines/harness.ts';
import { arbitraryHostileString } from './values.ts';

/** The time that a property may take. */
const long = 3_600_000;

const page = `<script module>
  let data: any = {};
  export function setData(value: any): void { data = value; }
  export function read(): any { return data; }
</script>
<script>
  import { $memo, $signal } from 'brumate/signals';
  import Profile from './Profile.brm';
  const d = read();
  let held = $signal(d.state);
  let n = $signal(0);
  const later = $memo(await d.later);
</script>
#head {
  <title>{d.title}</title>
}
<button class="use" onClick=(() => { n++; console.log(held); })>{n}</button>
<p class="text">{d.text}</p>
<p class="attr" title=(d.attr)>x</p>
#loading {
  <Profile name=later />
} #else {
  <p class="fb">loading</p>
}
#defer ('idle') {
  <p class="deferred">{d.text}</p>
  <button class="more" onClick=(() => n++)>{n}</button>
} #else {
  <p class="dfb">wait</p>
}
`;

const profile = `<script>
  import { $props } from 'brumate/signals';
  const { name } = $props<{ name: string }>();
</script>
#head {
  <title>{name}</title>
}
<p class="name">{name}</p>
`;

/** Strings that end a script, a comment, a title or a style, or open a tag, in HTML. */
const htmlFragments = [
  '</script>',
  '</SCRIPT x>',
  '<script>',
  '<!--',
  '-->',
  '--!>',
  '<!',
  '</title>',
  '</style>',
  '</textarea>',
  '<template>',
  '</template>',
  '<![CDATA[',
  ']]>',
  ' ',
  ' ',
  '\ud800',
  '"',
  "'",
  '&amp;',
  '&',
];

/** A string for the page: random hostile text, or fragments that HTML reads as markup. */
function arbitraryText(): fc.Arbitrary<string> {
  return fc.oneof(
    arbitraryHostileString(),
    fc
      .array(fc.oneof(fc.constantFrom(...htmlFragments), fc.constant('a')), {
        minLength: 1,
        maxLength: 4,
      })
      .map((parts) => parts.join('')),
  );
}

interface Texts {
  state: string[];
  text: string;
  attr: string;
  title: string;
  later: string;
}

const arbitraryTexts = fc.record({
  state: fc.array(arbitraryText(), { maxLength: 3 }),
  text: arbitraryText(),
  attr: arbitraryText(),
  title: arbitraryText(),
  later: arbitraryText(),
});

/** The same page with strings that are plain. Its elements are the ones that the page must have. */
const plain: Texts = {
  state: ['x'],
  text: 'x',
  attr: 'x',
  title: 'x',
  later: 'x',
};

let prepared: Prepared;
let module: { setData: (value: unknown) => void; default: unknown };
let tree: { page: () => Promise<unknown> };

beforeAll(async () => {
  prepared = prepare('html', page, { 'Profile.brm': profile });
  module = await import(/* @vite-ignore */ pathToFileURL(join(prepared.dir, 'Page.brm.ts')).href);
  tree = { page: async () => module };
});

afterAll(() => release(prepared));

/** The string as UTF-8 holds it: a lone surrogate becomes U+FFFD. */
function wellFormed(text: string): string {
  return (text as string & { toWellFormed(): string }).toWellFormed();
}

/** The page that the server sends for a request, after every part of its stream. */
async function fetchText(texts: Texts, headers: Record<string, string> = {}): Promise<string> {
  module.setData({ ...texts, later: Promise.resolve(texts.later) });
  const response = await handleRoute(tree as never, new Request('http://localhost/', { headers }));
  return response!.text();
}

interface Shape {
  /** The elements, in order, with the names of their attributes. Templates are entered. */
  elements: string[];
  /** The text of each script. */
  scripts: string[];
  document: Document;
}

function shapeOf(html: string): Shape {
  const document = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  const elements: string[] = [];
  const scripts: string[] = [];
  function walk(parent: ParentNode): void {
    for (const element of parent.querySelectorAll('*')) {
      elements.push(`${element.localName}[${element.getAttributeNames().join(' ')}]`);
      if (element.localName === 'script') {
        scripts.push(element.textContent ?? '');
      }
      if (element instanceof HTMLTemplateElement) {
        walk(element.content);
      }
    }
  }
  walk(document);
  return { elements, scripts, document };
}

/** No script of the output ends itself, opens a comment or opens a script. */
function expectSafeScripts(shape: Shape): void {
  for (const text of shape.scripts) {
    expect(text.toLowerCase().includes('</script')).toBe(false);
    expect(text.includes('<!--')).toBe(false);
    expect(text.toLowerCase().includes('<script')).toBe(false);
  }
}

describe('html of the server', () => {
  it(
    'RES-03: strings in state, text, attributes, titles, a late body and a deferred body add no element and end no script',
    async () => {
      const expected = shapeOf(await fetchText(plain));
      const expectedDefer = shapeOf(await fetchText(plain, { 'x-brumate-defer': '1 0:1' }));
      expect(expected.scripts.length).toBeGreaterThan(2);
      expect(expectedDefer.scripts.length).toBeGreaterThan(0);
      await assertProperty(arbitraryTexts, async (texts) => {
        const whole = shapeOf(await fetchText(texts));
        expectSafeScripts(whole);
        expect(whole.elements).toEqual(expected.elements);
        // The strings are in the page as they are. The response is UTF-8, which cannot hold a lone
        // surrogate, so the page has U+FFFD in its place.
        expect(whole.document.querySelector('.text')!.textContent).toBe(wellFormed(texts.text));
        expect(whole.document.querySelector('.attr')!.getAttribute('title')).toBe(
          wellFormed(texts.attr),
        );
        expect(whole.document.querySelector('template[b-l] .name')).toBeNull();
        const late = whole.document.querySelector<HTMLTemplateElement>('template[b-l="0"]')!;
        expect(late.content.querySelector('.name')!.textContent).toBe(wellFormed(texts.later));

        const deferred = shapeOf(await fetchText(texts, { 'x-brumate-defer': '1 0:1' }));
        expectSafeScripts(deferred);
        expect(deferred.elements).toEqual(expectedDefer.elements);
        const body = deferred.document.querySelector<HTMLTemplateElement>('template[b-l]')!;
        expect(body.content.querySelector('.deferred')!.textContent).toBe(wellFormed(texts.text));
      });
    },
    long,
  );
});
