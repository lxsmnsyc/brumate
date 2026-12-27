import * as fc from 'fast-check';

/** A node of a generated page: a component, or a block around more nodes. */
export type Node =
  | { kind: 'leaf' }
  | { kind: 'box'; children: Node[] }
  /** A component that renders its children in a portal of its own, whose target changes. */
  | { kind: 'modal'; children: Node[] }
  /** A component that inserts its children in a block that `inner` drives. */
  | { kind: 'host'; children: Node[] }
  /** A `#head` block, whose markup is in the head of the document. */
  | { kind: 'head' }
  /** Markup of the page that shows a signal of the page. */
  | { kind: 'text' }
  | { kind: 'portal'; moves: boolean; children: Node[] }
  | { kind: 'if'; children: Node[] }
  | { kind: 'for'; children: Node[] };

/** What the signals of a page hold. */
export interface PageState {
  inner: boolean;
  rows: number[];
}

/** A component that logs when its `$client` callback runs, and in its cleanup. */
function component(body: string): string {
  return `<script>
  import { $client, $props } from 'brumate/signals';

  const { name, open, target, children } = $props<{
    name: string;
    open?: boolean;
    target?: string;
    children?: unknown;
  }>();

  $client(() => {
    const log = ((globalThis as any).scopeLog ??= []);
    log.push(\`up:\${name}\`);
    return () => log.push(\`down:\${name}\`);
  }, 'load');
</script>

${body}
`;
}

/** A name that each row and each instance of a node has for itself. */
function nameOf(id: number, rows: (string | number)[]): string {
  let name = `n${id}`;
  for (const row of rows) {
    name += `_${row}`;
  }
  return name;
}

/** The markup of the nodes. `next` numbers the nodes in the order of the source. */
function markup(nodes: Node[], rows: string[], next: { id: number }): string {
  let out = '';
  for (const node of nodes) {
    const id = next.id++;
    const name = `(\`${nameOf(
      id,
      rows.map((row) => `\${${row}}`),
    )}\`)`;
    if (node.kind === 'leaf') {
      out += `<Leaf name=${name} />\n`;
    } else if (node.kind === 'box') {
      out += `<Box name=${name}>\n${markup(node.children, rows, next)}</Box>\n`;
    } else if (node.kind === 'modal') {
      const header = `<Modal name=${name} target=target>`;
      out += `${header}\n${markup(node.children, rows, next)}</Modal>\n`;
    } else if (node.kind === 'host') {
      const header = `<Host name=${name} open=inner>`;
      // An element ends the children. Children that end in a block pass no export, so they keep
      // the values of their first render, which is not what these pages check.
      out += `${header}\n${markup(node.children, rows, next)}<br />\n</Host>\n`;
    } else if (node.kind === 'head') {
      out += '#head {\n<meta name="held" />\n}\n';
    } else if (node.kind === 'text') {
      out += '<p class="value">{count}</p>\n';
    } else if (node.kind === 'portal') {
      const header = node.moves ? ' (target)' : '';
      out += `#portal${header} {\n${markup(node.children, rows, next)}}\n`;
    } else if (node.kind === 'if') {
      out += `#if (inner) {\n${markup(node.children, rows, next)}}\n`;
    } else {
      const row = `r${id}`;
      out += `#for (${row} of rows by ${row}) {\n${markup(node.children, [...rows, row], next)}}\n`;
    }
  }
  return out;
}

/** The files of a page that renders the nodes in a block that the toggle button closes. */
export function pageFiles(nodes: Node[]): Record<string, string> {
  const page = `<script>
  import { $props, $signal } from 'brumate/signals';
  import Leaf from './Leaf.brm';
  import Box from './Box.brm';
  import Modal from './Modal.brm';
  import Host from './Host.brm';

  const { startShow, startInner, startRows } = $props<{
    startShow: boolean;
    startInner: boolean;
    startRows: number[];
  }>();
  let show = $signal(startShow);
  let inner = $signal(startInner);
  let rows = $signal<number[]>(startRows);
  let target = $signal('#a');
  let count = $signal(0);
</script>

<button class="toggle" onClick=(() => (show = !show))>Show</button>
<button class="inner" onClick=(() => (inner = !inner))>Inner</button>
<button class="reverse" onClick=(() => (rows = [...rows].reverse()))>Reverse</button>
<button class="move" onClick=(() => (target = target === '#a' ? '#b' : '#a'))>Move</button>
<button class="count" onClick=(() => count++)>Count</button>
<div id="a"></div>
<div id="b"></div>
#if (show) {
${markup(nodes, [], { id: 0 })}}
`;
  return {
    'Page.brm': page,
    'Leaf.brm': component('<i>{name}</i>'),
    'Box.brm': component('<div>{children}</div>'),
    'Modal.brm': component('#portal (target) {\n  <div>{children}</div>\n}'),
    'Host.brm': component('#if (open) {\n  {children}\n}'),
  };
}

/** True if `inner` can close a part of the nodes on its own, in a block or a host. */
function closesInParts(nodes: Node[]): boolean {
  for (const node of nodes) {
    if (node.kind === 'if' || node.kind === 'host') {
      return true;
    }
    if ('children' in node && closesInParts(node.children)) {
      return true;
    }
  }
  return false;
}

/**
 * The names of the components that the nodes show, in the order their cleanups run: each after
 * what is in it, and siblings in the order of the source. With `moving`, it also collects the
 * names in each portal that has a target that changes, one list for each portal. `heads` gets one
 * entry for each `#head` that shows. `hosted` gets the names in each host that only `inner` closes,
 * with no block of its own in it, one list for each host.
 */
export function closingOrder(
  nodes: Node[],
  state: PageState,
  moving: string[][] = [],
  heads: number[] = [],
  hosted: string[][] = [],
): string[] {
  const names: string[] = [];
  const next = { id: 0 };
  // Numbers the nodes as `markup` does, and takes the names of those that show.
  function visit(list: Node[], rows: number[], shown: boolean, out: string[]): void {
    for (const node of list) {
      const id = next.id++;
      if (node.kind === 'leaf') {
        if (shown) {
          out.push(nameOf(id, rows));
        }
      } else if (node.kind === 'box') {
        visit(node.children, rows, shown, out);
        if (shown) {
          out.push(nameOf(id, rows));
        }
      } else if (node.kind === 'modal') {
        const own: string[] = [];
        visit(node.children, rows, shown, own);
        out.push(...own);
        if (shown) {
          out.push(nameOf(id, rows));
          if (own.length > 0) {
            moving.push(own);
          }
        }
      } else if (node.kind === 'text') {
        continue;
      } else if (node.kind === 'head') {
        if (shown) {
          heads.push(id);
        }
      } else if (node.kind === 'host') {
        const own: string[] = [];
        visit(node.children, rows, shown && state.inner, own);
        out.push(...own);
        if (own.length > 0 && !closesInParts(node.children)) {
          hosted.push(own);
        }
        if (shown) {
          out.push(nameOf(id, rows));
        }
      } else if (node.kind === 'portal') {
        const own: string[] = [];
        visit(node.children, rows, shown, own);
        out.push(...own);
        if (node.moves && own.length > 0) {
          moving.push(own);
        }
      } else if (node.kind === 'if') {
        visit(node.children, rows, shown && state.inner, out);
      } else {
        const start = next.id;
        for (const row of state.rows) {
          next.id = start;
          visit(node.children, [...rows, row], shown, out);
        }
        // With no row, the nodes in the list still count.
        next.id = start;
        visit(node.children, rows, false, out);
      }
    }
  }
  visit(nodes, [], true, names);
  return names;
}

/** Nodes up to `depth` blocks deep. What moves to another target holds nothing else that moves. */
function arbitraryNodes(
  depth: number,
  moves: boolean,
  rows: boolean,
  portals: boolean,
): fc.Arbitrary<Node[]> {
  const leaf = fc.constant<Node>({ kind: 'leaf' });
  const text = fc.constant<Node>({ kind: 'text' });
  if (depth === 0) {
    const head = fc.constant<Node>({ kind: 'head' });
    return fc.array(fc.oneof(leaf, text, head), { minLength: 1, maxLength: 2 });
  }
  function inner(
    allowMoves: boolean,
    allowRows: boolean,
    allowPortals: boolean,
  ): fc.Arbitrary<Node[]> {
    return arbitraryNodes(depth - 1, allowMoves, allowRows, allowPortals);
  }
  const options: { weight: number; arbitrary: fc.Arbitrary<Node> }[] = [
    { weight: 3, arbitrary: leaf },
    { weight: 1, arbitrary: text },
    { weight: 1, arbitrary: fc.constant<Node>({ kind: 'head' }) },
    {
      weight: 2,
      arbitrary: inner(moves, rows, portals).map((children): Node => ({ kind: 'host', children })),
    },
    {
      weight: 3,
      arbitrary: inner(moves, rows, portals).map((children): Node => ({ kind: 'box', children })),
    },
    {
      weight: 2,
      arbitrary: inner(moves, rows, portals).map((children): Node => ({ kind: 'if', children })),
    },
  ];
  if (portals) {
    options.push({
      weight: 2,
      arbitrary: inner(moves, rows, true).map((children): Node => ({
        kind: 'portal',
        moves: false,
        children,
      })),
    });
  }
  // A host with a portal between two components, whose cleanups must keep that order.
  if (portals) {
    options.push({
      weight: 2,
      arbitrary: fc
        .record({ moved: fc.boolean(), children: inner(false, rows, true) })
        .map(({ moved, children }): Node => ({
          kind: 'host',
          children: [
            { kind: 'leaf' },
            { kind: 'portal', moves: moved && moves, children },
            { kind: 'leaf' },
          ],
        })),
    });
  }
  if (moves && portals) {
    options.push(
      {
        weight: 2,
        arbitrary: inner(false, rows, true).map((children): Node => ({
          kind: 'portal',
          moves: true,
          children,
        })),
      },
      {
        weight: 2,
        arbitrary: inner(false, rows, true).map((children): Node => ({ kind: 'modal', children })),
      },
    );
  }
  // One list deep, so a page stays small.
  if (rows) {
    options.push({
      weight: 1,
      arbitrary: inner(moves, false, portals).map((children): Node => ({ kind: 'for', children })),
    });
  }
  return fc.array(fc.oneof(...options), { minLength: 1, maxLength: 3 });
}

export function arbitraryPage(): fc.Arbitrary<Node[]> {
  return arbitraryNodes(3, true, true, true);
}
