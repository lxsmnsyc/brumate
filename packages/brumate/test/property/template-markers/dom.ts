// Reads of the document that the page properties compare: the markup that the user sees, the
// structure of the markers, and the nodes that the runtime finds for them.
import { parseId } from '../../../src/runtime/shared.ts';

/**
 * The markup that the user sees: no comments, scripts or `b-` attributes, attributes in order,
 * and adjacent text joined with the empty text dropped.
 */
export function visibleMarkup(container: Element): string {
  const copy = container.cloneNode(true) as Element;
  for (const node of copy.querySelectorAll('script, style')) {
    node.remove();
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
    kept.sort((first, second) => (first[0] < second[0] ? -1 : 1));
    for (const [name, value] of kept) {
      element.setAttribute(name, value);
    }
  }
  // A `<select>` and a `<textarea>` hold their value in a property, which the markup omits.
  copy.normalize();
  return copy.innerHTML.replaceAll('><', '>\n<');
}

/** The comments under a root, in document order. */
export function commentsOf(root: Node): Comment[] {
  const found: Comment[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    found.push(node as Comment);
  }
  return found;
}

const END = /^\/[btilP]$/;
const START = /^[btilP]-?\d/;

/** The key that the page indexes a start marker by: a block marker without its branch. */
export function markerKeyOf(data: string): string {
  return data[0] === 'b' ? data.split(':').slice(0, 2).join(':') : data;
}

/**
 * Problems with the markers under a root, or an empty list. Every start marker has its end
 * marker in the same parent at the same depth, no start key is twice in the page, and no
 * placeholder comment of a template (`x` and a number) is left.
 */
export function markerProblems(root: Node): string[] {
  const problems: string[] = [];
  const keys = new Set<string>();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
  const parents = new Set<Node>();
  for (let node = walker.currentNode; node;) {
    parents.add(node);
    const next = walker.nextNode();
    if (!next) {
      break;
    }
    node = next;
  }
  for (const parent of parents) {
    const stack: string[] = [];
    for (const child of parent.childNodes) {
      if (child.nodeType !== Node.COMMENT_NODE) {
        continue;
      }
      const data = (child as Comment).data;
      if (/^x\d+$/.test(data)) {
        problems.push(`Placeholder <!--${data}--> is left`);
      } else if (START.test(data)) {
        stack.push(data[0]!);
        const key = markerKeyOf(data);
        if (keys.has(key)) {
          problems.push(`Marker key ${key} is in the page twice`);
        }
        keys.add(key);
      } else if (END.test(data)) {
        const open = stack.pop();
        if (open !== data[1]) {
          problems.push(`End marker <!--${data}--> closes ${open ?? 'nothing'}`);
        }
      }
    }
    if (stack.length > 0) {
      problems.push(`Start markers of ${stack.join('')} have no end in the same parent`);
    }
  }
  return problems;
}

/** The start markers under a root whose key the runtime must find: inserts, blocks and items. */
export function startMarkers(root: Node): Comment[] {
  return commentsOf(root).filter((comment) => START.test(comment.data));
}

/** The elements under a root that carry an anchor, with the scope and index that it names. */
export function anchoredElements(
  root: Element,
): { element: Element; scope: ReturnType<typeof parseId>; anchor: number }[] {
  const found: { element: Element; scope: ReturnType<typeof parseId>; anchor: number }[] = [];
  for (const element of root.querySelectorAll('[b-b]')) {
    const key = element.getAttribute('b-b')!;
    const colon = key.indexOf(':');
    found.push({
      element,
      scope: parseId(key.slice(0, colon)),
      anchor: Number(key.slice(colon + 1)),
    });
  }
  return found;
}

/**
 * The block markers under a root in document order, without their scope ID. The server and the
 * browser give the same anchor and branch to the same block, and scope IDs differ.
 */
export function blockShape(root: Node): string[] {
  const shape: string[] = [];
  for (const comment of commentsOf(root)) {
    const match = /^b-?[\d.]+(:.*)$/.exec(comment.data);
    if (match) {
      shape.push(`b${match[1]}`);
    }
  }
  return shape;
}
