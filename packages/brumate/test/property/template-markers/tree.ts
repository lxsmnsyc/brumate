// A generator of the HTML of a template: trees of elements, text and comments, where some
// elements carry `b-x` and some comments are `x` and a number, as the compiler writes them.
// Every tree is valid for the parser: no tag moves, so the parsed tree is the generated tree.
import * as fc from 'fast-check';

export type Tree =
  | { kind: 'text'; value: string }
  /** A `<!--x…-->` placeholder of a text insert, a nested block or a component. */
  | { kind: 'mark' }
  /** Another comment, such as the end marker of a block, or the start of one in `children`. */
  | { kind: 'comment'; data: string }
  | { kind: 'element'; tag: string; marked: boolean; children: Tree[] };

type Context = 'flow' | 'inline' | 'list' | 'table' | 'rows' | 'cells' | 'select' | 'svg';

const voidTags = ['br', 'input', 'hr'];

function leaf(context: Context): fc.Arbitrary<Tree>[] {
  const mark = fc.constant<Tree>({ kind: 'mark' });
  const comment = fc
    .constantFrom('/b', '/t', 'b1:2', 'b1:3:1', 'i4', '/i', 't1:2')
    .map((data): Tree => ({ kind: 'comment', data }));
  const text = fc
    .constantFrom('a', ' ', 'bc', ' d ')
    .map((value): Tree => ({ kind: 'text', value }));
  if (context === 'flow' || context === 'inline') {
    return [text, mark, mark, comment];
  }
  if (context === 'svg') {
    return [mark, comment];
  }
  // Tables, lists and selects take comments but not text.
  return [mark, comment];
}

function element(
  tag: string,
  context: Context,
  depth: number,
  allowMark: boolean,
): fc.Arbitrary<Tree> {
  return fc
    .record({
      marked: allowMark ? fc.boolean() : fc.constant(false),
      children: arbitraryChildren(context, depth - 1),
    })
    .map(({ marked, children }): Tree => ({ kind: 'element', tag, marked, children }));
}

function arbitraryChildren(context: Context, depth: number): fc.Arbitrary<Tree[]> {
  return fc.array(arbitraryTree(context, depth), { maxLength: depth <= 0 ? 2 : 4 }).map(joinText);
}

/** Adjacent text is one text node in HTML, so the tree holds it once. */
function joinText(children: Tree[]): Tree[] {
  const joined: Tree[] = [];
  for (const child of children) {
    const last = joined.at(-1);
    if (child.kind === 'text' && last?.kind === 'text') {
      joined[joined.length - 1] = { kind: 'text', value: last.value + child.value };
    } else {
      joined.push(child);
    }
  }
  return joined;
}

function arbitraryTree(context: Context, depth: number): fc.Arbitrary<Tree> {
  const options = leaf(context);
  if (depth > 0) {
    switch (context) {
      case 'flow': {
        options.push(
          element('div', 'flow', depth, true),
          element('span', 'inline', depth, true),
          element('p', 'inline', depth, true),
          element('ul', 'list', depth, true),
          element('table', 'table', depth, true),
          element('select', 'select', depth, true),
          fc
            .constantFrom(...voidTags)
            .map((tag): Tree => ({ kind: 'element', tag, marked: false, children: [] })),
          fc
            .constantFrom(...voidTags)
            .map((tag): Tree => ({ kind: 'element', tag, marked: true, children: [] })),
        );
        break;
      }
      case 'inline': {
        options.push(
          element('b', 'inline', depth, true),
          fc.constant<Tree>({ kind: 'element', tag: 'br', marked: true, children: [] }),
        );
        break;
      }
      case 'list': {
        options.push(element('li', 'flow', depth, true));
        break;
      }
      case 'table': {
        options.push(element('tbody', 'rows', depth, true), element('thead', 'rows', depth, false));
        break;
      }
      case 'rows': {
        options.push(element('tr', 'cells', depth, true));
        break;
      }
      case 'cells': {
        options.push(element('td', 'flow', depth, true), element('th', 'flow', depth, true));
        break;
      }
      case 'select': {
        options.push(
          fc.record({ marked: fc.boolean() }).map(({ marked }): Tree => ({
            kind: 'element',
            tag: 'option',
            marked,
            children: [{ kind: 'text', value: 'o' }],
          })),
        );
        break;
      }
      case 'svg': {
        options.push(element('g', 'svg', depth, true), element('rect', 'svg', depth, true));
        break;
      }
    }
  }
  return fc.oneof(...options);
}

/** The trees of a template: HTML, or SVG that the template wraps in an `<svg>`. */
export function arbitraryTemplateTree(foreign: boolean): fc.Arbitrary<Tree[]> {
  return arbitraryChildren(foreign ? 'svg' : 'flow', 3);
}

/** The number of marks in a tree: marked elements and placeholders. */
export function countMarks(trees: Tree[]): number {
  let count = 0;
  for (const tree of trees) {
    if (tree.kind === 'mark' || (tree.kind === 'element' && tree.marked)) {
      count++;
    }
    if (tree.kind === 'element') {
      count += countMarks(tree.children);
    }
  }
  return count;
}

/** A permutation of the numbers 0 to `count - 1`, from a seed, so the marks are not in order. */
export function permutation(count: number, seed: number): number[] {
  const numbers = Array.from({ length: count }, (_, index) => index);
  let state = seed % 2_147_483_647 || 1;
  for (let at = count - 1; at > 0; at--) {
    state = (state * 48_271) % 2_147_483_647;
    const other = state % (at + 1);
    [numbers[at], numbers[other]] = [numbers[other]!, numbers[at]!];
  }
  return numbers;
}

/** The HTML of a tree, with its marks numbered from `numbers` in the order of the markup. */
export function printTrees(trees: Tree[], numbers: number[]): string {
  const next = [...numbers];
  function print(list: Tree[]): string {
    let out = '';
    for (const tree of list) {
      switch (tree.kind) {
        case 'text': {
          out += tree.value;
          break;
        }
        case 'mark': {
          out += `<!--x${next.shift()}-->`;
          break;
        }
        case 'comment': {
          out += `<!--${tree.data}-->`;
          break;
        }
        case 'element': {
          const attribute = tree.marked ? ` b-x="${next.shift()}"` : '';
          out += voidTags.includes(tree.tag)
            ? `<${tree.tag}${attribute}>`
            : `<${tree.tag}${attribute}>${print(tree.children)}</${tree.tag}>`;
          break;
        }
      }
    }
    return out;
  }
  return print(trees);
}

/**
 * The shape that the parser must give: elements with their tags, comments with their data, and
 * text as `#`, with marked elements and placeholders as they are in the HTML.
 */
export function shapeOfTrees(trees: Tree[], numbers: number[]): string[] {
  const next = [...numbers];
  function shape(list: Tree[]): string[] {
    const out: string[] = [];
    for (const tree of list) {
      switch (tree.kind) {
        case 'text': {
          out.push('#');
          break;
        }
        case 'mark': {
          out.push(`<!--x${next.shift()}-->`);
          break;
        }
        case 'comment': {
          out.push(`<!--${tree.data}-->`);
          break;
        }
        case 'element': {
          if (tree.marked) {
            next.shift();
          }
          out.push(`<${tree.tag}>[${shape(tree.children).join(',')}]`);
          break;
        }
      }
    }
    return out;
  }
  return shape(trees);
}
