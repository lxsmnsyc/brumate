// A forest of markers, anchors, text and comments that are not markers, as a model that builds
// DOM or prints HTML. See `markers.test.ts` for what it checks.
import * as fc from 'fast-check';

export type Item =
  | { kind: 'text'; value: string }
  | { kind: 'note'; data: string }
  | { kind: 'element'; anchored: boolean; children: Item[] }
  | { kind: 'range'; letter: 'b' | 't' | 'i'; branch: number | undefined; children: Item[] };

/** Comments that are not markers: they start with a marker letter, but no digit follows. */
export const notes: string[] = [
  'b',
  'bold',
  'title',
  'i am',
  'l',
  'P',
  'text',
  ' b1:2 ',
  'x1',
  't-',
  'Q1',
];

export function arbitraryItems(depth: number): fc.Arbitrary<Item[]> {
  const leaf = fc.oneof(
    fc.constantFrom('a', ' ', 'bc').map((value): Item => ({ kind: 'text', value })),
    fc.constantFrom(...notes).map((data): Item => ({ kind: 'note', data })),
  );
  const options = [leaf];
  if (depth > 0) {
    const children = arbitraryItems(depth - 1);
    options.push(
      fc.record({ anchored: fc.boolean(), children }).map((value): Item => ({
        kind: 'element',
        anchored: value.anchored,
        children: value.children,
      })),
      fc
        .record({
          letter: fc.constantFrom('b', 't', 'i'),
          branch: fc.option(fc.integer({ min: -1, max: 3 }), { nil: undefined }),
          children,
        })
        .map((value): Item => ({
          kind: 'range',
          letter: value.letter as 'b' | 't' | 'i',
          branch: value.letter === 'b' ? value.branch : undefined,
          children: value.children,
        })),
    );
  }
  return fc.array(fc.oneof(...options), { maxLength: depth === 0 ? 2 : 3 });
}

export interface Built {
  /** Each start marker with its end marker and its key. */
  ranges: { start: Comment; end: Comment; key: string }[];
  /** Each anchored element with its scope and anchor. */
  anchors: { element: Element; scope: number; anchor: number }[];
}

let next = 1;

/** The scope numbers of a case start where the last case stopped, so the page index has no clash. */
export function fresh(): number {
  return next++;
}

/** Builds the DOM of a forest under a parent, and records its markers. */
export function build(items: Item[], parent: Node, built: Built): void {
  for (const item of items) {
    switch (item.kind) {
      case 'text': {
        parent.appendChild(document.createTextNode(item.value));
        break;
      }
      case 'note': {
        parent.appendChild(document.createComment(item.data));
        break;
      }
      case 'element': {
        const element = document.createElement('div');
        if (item.anchored) {
          const scope = 100_000 + fresh();
          const anchor = built.anchors.length;
          element.setAttribute('b-b', `${scope}:${anchor}`);
          built.anchors.push({ element, scope, anchor });
        }
        parent.appendChild(element);
        build(item.children, element, built);
        break;
      }
      case 'range': {
        const scope = 100_000 + fresh();
        const anchor = built.ranges.length;
        let data = `${item.letter}${scope}`;
        if (item.letter !== 'i') {
          data += `:${anchor}`;
        }
        const key = data;
        if (item.branch !== undefined) {
          data += `:${item.branch}`;
        }
        const start = document.createComment(data);
        const end = document.createComment(`/${item.letter}`);
        parent.appendChild(start);
        build(item.children, parent, built);
        parent.appendChild(end);
        built.ranges.push({ start, end, key });
        break;
      }
    }
  }
}

/** The HTML of a forest. The same forest and base give the same keys, so two prints clash on purpose. */
export function printItems(items: Item[], base: number): string {
  let count = 0;
  let anchors = 0;
  function print(list: Item[]): string {
    let out = '';
    for (const item of list) {
      switch (item.kind) {
        case 'text': {
          out += item.value;
          break;
        }
        case 'note': {
          out += `<!--${item.data}-->`;
          break;
        }
        case 'element': {
          const attribute = item.anchored ? ` b-b="${base + count++}:${anchors++}"` : '';
          out += `<div${attribute}>${print(item.children)}</div>`;
          break;
        }
        case 'range': {
          const scope = base + count++;
          const key = item.letter === 'i' ? `i${scope}` : `${item.letter}${scope}:${count}`;
          const data = item.branch === undefined ? key : `${key}:${item.branch}`;
          out += `<!--${data}-->${print(item.children)}<!--/${item.letter}-->`;
          break;
        }
      }
    }
    return out;
  }
  return print(items);
}

/** The keys that the runtime indexes the start markers of a printed forest by. */
export function keysOf(html: string): string[] {
  const keys: string[] = [];
  for (const match of html.matchAll(/<!--([btilP]-?\d[^>]*?)-->/g)) {
    const data = match[1]!;
    keys.push(data[0] === 'b' ? data.split(':').slice(0, 2).join(':') : data);
  }
  return keys;
}
