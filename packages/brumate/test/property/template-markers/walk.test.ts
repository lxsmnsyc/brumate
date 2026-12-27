// @vitest-environment happy-dom
/**
 * The walk of a cloned template reaches the marked nodes (TPL-01, TPL-04), and the parser keeps
 * the comments and text where the compiler put them (TPL-02, TPL-10).
 *
 * The oracle is a plain walk of the DOM that a second parse of the same HTML gives: the path of
 * each `b-x` element and each `<!--x…-->` comment, found by the position among the child nodes.
 * `clone` must give, for each number, the node at that path of its own fragment, with the kind
 * that the HTML has there. The shape of the clone must be the shape of the generated tree.
 */
import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { clone, template } from '../../../src/runtime/client.ts';
import { assertProperty } from '../support/run.ts';
import {
  arbitraryTemplateTree,
  countMarks,
  permutation,
  printTrees,
  shapeOfTrees,
} from './tree.ts';

/** The nodes that a template marks, by number, with their path from the root and their kind. */
function marksOfHtml(
  html: string,
  foreign: string | undefined,
): { root: DocumentFragment; found: Map<number, { path: number[]; kind: string }> } {
  const holder = document.createElement('template');
  holder.innerHTML = foreign ? `<${foreign}>${html}</${foreign}>` : html;
  const root = holder.content;
  if (foreign) {
    root.replaceChildren(...root.firstChild!.childNodes);
  }
  const found = new Map<number, { path: number[]; kind: string }>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    let number: number | undefined;
    if (node.nodeType === Node.ELEMENT_NODE && (node as Element).hasAttribute('b-x')) {
      number = Number((node as Element).getAttribute('b-x'));
    } else if (node.nodeType === Node.COMMENT_NODE && /^x\d+$/.test((node as Comment).data)) {
      number = Number((node as Comment).data.slice(1));
    }
    if (number !== undefined) {
      found.set(number, { path: pathOf(root, node), kind: kindOf(node) });
    }
  }
  return { root, found };
}

function pathOf(root: Node, node: Node): number[] {
  const path: number[] = [];
  for (let at: Node = node; at !== root; at = at.parentNode!) {
    path.unshift(Array.prototype.indexOf.call(at.parentNode!.childNodes, at));
  }
  return path;
}

function kindOf(node: Node): string {
  return node.nodeType === Node.ELEMENT_NODE
    ? `<${(node as Element).localName}>`
    : `<!--${(node as Comment).data}-->`;
}

/** The shape of the children of a node, as `shapeOfTrees` writes it. */
function shapeOfDom(parent: Node): string[] {
  const out: string[] = [];
  for (const child of parent.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) {
      out.push('#');
    } else if (child.nodeType === Node.COMMENT_NODE) {
      out.push(`<!--${(child as Comment).data}-->`);
    } else {
      out.push(`<${(child as Element).localName}>[${shapeOfDom(child).join(',')}]`);
    }
  }
  return out;
}

const arbitraryCase = fc.record({
  foreign: fc.boolean(),
  trees: fc
    .boolean()
    .chain((foreign) => arbitraryTemplateTree(foreign).map((trees) => ({ foreign, trees }))),
  seed: fc.nat(),
});

describe('clone', () => {
  it('TPL-01, TPL-04: the walk gives each number the node that a plain walk of the parse finds, of the kind that the HTML has there', async () => {
    let marks = 0;
    await assertProperty(arbitraryCase, ({ trees: { foreign, trees }, seed }) => {
      const count = countMarks(trees);
      const numbers = permutation(count, seed);
      const html = printTrees(trees, numbers);
      const space = foreign ? 'svg' : undefined;
      marks += count;

      const expected = marksOfHtml(html, space);
      expect([...expected.found.keys()].toSorted((a, b) => a - b)).toEqual(
        Array.from({ length: count }, (_, index) => index),
      );
      const source = template(html, count, space);
      const cloned = clone(source);
      expect(cloned).toHaveLength(count + 1);
      const fragment = cloned[count] as unknown as DocumentFragment;
      expect(fragment.nodeType).toBe(Node.DOCUMENT_FRAGMENT_NODE);

      // Each number gives the node at the path and of the kind that the plain walk found.
      for (const [number, { path, kind }] of expected.found) {
        const node = cloned[number] as unknown as Node;
        expect(pathOf(fragment, node), `path of ${number} in ${html}`).toEqual(path);
        expect(kindOf(node), `kind of ${number} in ${html}`).toBe(kind);
      }
      // The marks leave the elements, and the placeholders stay for the render to replace.
      expect(fragment.querySelector('[b-x]')).toBeNull();
      // The parser kept the comments and the text where the compiler put them.
      expect(shapeOfDom(fragment)).toEqual(shapeOfTrees(trees, numbers));
    });
    expect(marks).toBeGreaterThan(0);
  });

  it('TPL-01: two clones of one template share no node, and a change to one leaves the other as it was', async () => {
    await assertProperty(arbitraryCase, ({ trees: { foreign, trees }, seed }) => {
      const count = countMarks(trees);
      const html = printTrees(trees, permutation(count, seed));
      const source = template(html, count, foreign ? 'svg' : undefined);
      const first = clone(source);
      const second = clone(source);
      const before = shapeOfDom(second[count] as unknown as Node);
      for (let index = 0; index <= count; index++) {
        expect(first[index]).not.toBe(second[index]);
      }
      // Remove what the first clone marks.
      for (let index = 0; index < count; index++) {
        (first[index] as unknown as ChildNode).remove();
      }
      expect(shapeOfDom(second[count] as unknown as Node)).toEqual(before);
      // A later clone is whole too, as the template is not the clone.
      expect(shapeOfDom(clone(source)[count] as unknown as Node)).toEqual(before);
    });
  });
});
