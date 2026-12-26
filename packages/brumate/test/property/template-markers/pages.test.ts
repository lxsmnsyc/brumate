// @vitest-environment happy-dom
/* oxlint-disable no-await-in-loop -- The steps of a case run in order, and each waits for the page. */
/**
 * Cloned templates, the server HTML and a resumed page agree (TPL-02, TPL-03, TPL-04, TPL-05,
 * TPL-06, TPL-10, TPL-11).
 *
 * One generated component is rendered twice in one page: by the server, which the loader resumes
 * (`.srv`), and by the browser from scratch after a click (`.cli`), which clones its templates.
 * Markup that the compiler chose to render as HTML in the browser is rendered the same way.
 * The oracles are the page format (`website/docs/page-format.md`) and the other render: the two
 * show the same markup at the start and after every click, each marker has its end in the same
 * parent, no placeholder of a template is left, and the runtime finds the node that each marker
 * and each anchor names.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { compile } from '../../../src/index.ts';
import { parseId } from '../../../src/runtime/shared.ts';
import { assertProperty } from '../support/run.ts';
import { open, pause, prepare, release } from '../block-machines/harness.ts';
import type { Opened, Prepared } from '../block-machines/harness.ts';
import {
  anchoredElements,
  blockShape,
  markerKeyOf,
  markerProblems,
  startMarkers,
  visibleMarkup,
} from './dom.ts';
import {
  arbitraryMarkup,
  buttons,
  clickValues,
  expectedText,
  hostSource,
  printComponent,
  startValues,
} from './markup.ts';
import type { ComponentMarkup, Piece } from './markup.ts';

const long = 3_600_000;

/** The runs of a property that compiles two components for each case. `FC_RUNS` above this is capped. */
function pageRuns(cap: number): number {
  const wanted = Number(process.env.FC_RUNS ?? 100);
  return Math.min(Number.isInteger(wanted) ? wanted : 100, cap);
}

let prepared: Prepared | undefined;
let opened: Opened | undefined;

afterEach(() => {
  opened?.stop();
  opened = undefined;
  if (prepared) {
    release(prepared);
  }
  prepared = undefined;
});

/** How the cases rendered, to show that the properties see clones and markers. */
const seen = { cases: 0, cloned: 0, viaHtml: 0, markers: 0 };

/** The helpers of cloned templates that the generated renders called, by name. */
const helpers = new Map<string, number>();

function counter(): number {
  return (globalThis as { propertyClicks?: number }).propertyClicks ?? 0;
}

/** Clicks the button of a container and waits until its handler has run and the page has settled. */
async function click(container: string, name: string): Promise<void> {
  const button = document.querySelector<HTMLElement>(`${container} .${name}`);
  if (button === null) {
    throw new Error(`No button ${name} in ${container}`);
  }
  const before = counter();
  button.click();
  const deadline = Date.now() + 3000;
  while (counter() === before && Date.now() < deadline) {
    await pause(1);
  }
  // The update that follows the handler.
  await pause(3);
}

/**
 * The node that the runtime takes for the start marker of an insert or a block: the node that
 * its scope keeps when the markup was cloned, else the marker that `findComment` finds.
 */
async function resolveMarker(data: string): Promise<Node | undefined> {
  const { findComment } = await import('../../../src/runtime/client/blocks.ts');
  const { scopes } = await import('../../../src/runtime/client/state.ts');
  const match = /^[tb](-?[\d.]+):(\d+)/.exec(data);
  if (match) {
    const kept = scopes.get(parseId(match[1]!))?.n?.[Number(match[2])];
    if (kept?.isConnected && kept.nodeType === Node.COMMENT_NODE) {
      return kept;
    }
  }
  return findComment(markerKeyOf(data));
}

/** Problems of the markers, and of the nodes that the runtime finds for them, under a container. */
async function pageProblems(container: Element): Promise<string[]> {
  const problems = markerProblems(container);
  const { findElement } = await import('../../../src/runtime/client/blocks.ts');
  for (const comment of startMarkers(container)) {
    // Items are found by their scope, which `lists.ts` keeps, so only inserts and blocks here.
    if (comment.data[0] !== 't' && comment.data[0] !== 'b') {
      continue;
    }
    if ((await resolveMarker(comment.data)) !== comment) {
      problems.push(`The runtime does not find <!--${comment.data}--> for its key`);
    }
  }
  for (const { element, scope, anchor } of anchoredElements(container)) {
    if (findElement(scope, anchor) !== element) {
      problems.push(
        `findElement(${scope}, ${anchor}) is not <${element.localName} b-b="${scope}:${anchor}">`,
      );
    }
  }
  // An element that an item scope keeps at the top of its body, between the markers of its list,
  // carries its `b-b`: the server writes it, and `list` reads the scope of the item from it.
  const { scopes } = await import('../../../src/runtime/client/state.ts');
  for (const found of scopes.values()) {
    if (found.i === undefined) {
      continue;
    }
    for (const node of found.n ?? []) {
      if (
        node?.nodeType === Node.ELEMENT_NODE &&
        node.isConnected &&
        container.contains(node) &&
        insideRange(node) &&
        !(node as Element).hasAttribute('b-b')
      ) {
        problems.push(`<${(node as Element).localName}> at the top of a body has no b-b`);
      }
    }
  }
  return problems;
}

/** True when an unmatched start marker of a block or an item comes before the node in its parent. */
function insideRange(node: Node): boolean {
  let depth = 0;
  for (let before = node.previousSibling; before; before = before.previousSibling) {
    if (before.nodeType !== Node.COMMENT_NODE) {
      continue;
    }
    const data = (before as Comment).data;
    if (/^\/[bi]$/.test(data)) {
      depth++;
    } else if (/^[bi]-?\d/.test(data)) {
      if (depth === 0) {
        return true;
      }
      depth--;
    }
  }
  return false;
}

async function runCase(spec: ComponentMarkup, steps: number[]): Promise<void> {
  const source = printComponent(spec);
  prepared = prepare('markers', hostSource, { 'Inner.brm': source });
  const render = readFileSync(join(prepared.dir, 'Inner.brm.render.ts'), 'utf8');
  seen.cases++;
  for (const name of render.matchAll(
    /\$\$b\.(clone|markBlock|fillBranch|fillList|keepText|appendText|putText|setContent|setText|setAttr|setAttrText|setSpread|listNodes|branchNodes|nodes|place)\(/g,
  )) {
    helpers.set(name[1]!, (helpers.get(name[1]!) ?? 0) + 1);
  }
  if (render.includes('$$b.clone(')) {
    seen.cloned++;
  } else {
    seen.viaHtml++;
  }
  (globalThis as { propertyClicks?: number }).propertyClicks = 0;
  opened = await open(prepared, {});
  const server = document.querySelector('.srv')!;
  // The server HTML parses to markers that match, before the core starts.
  expect(markerProblems(server)).toEqual([]);

  // The browser renders the same component from scratch, with the same values.
  await click('', 'show');
  const browser = document.querySelector('.cli')!;
  let values = startValues(spec);
  const compare = async (when: string): Promise<void> => {
    // Both renders show the text that the spec and the clicks give, not only each other's.
    const expected = expectedText(spec.body, values);
    for (const container of [server, browser]) {
      expect(container.querySelector('.body')!.textContent!.replaceAll(/\s+/g, '')).toBe(expected);
    }
    expect(visibleMarkup(browser), `${when}\n${source}`).toBe(visibleMarkup(server));
    // The same block has the same anchor and branch in both renders, whatever its scope ID.
    expect(blockShape(browser.querySelector('.body')!), `${when}\n${source}`).toEqual(
      blockShape(server.querySelector('.body')!),
    );
    for (const container of [server, browser]) {
      seen.markers += startMarkers(container).length;
      expect(await pageProblems(container), `${when}\n${source}`).toEqual([]);
    }
  };
  await compare('at the start');
  for (const step of steps) {
    const name = buttons[step % buttons.length]!;
    await click('.srv', name);
    await click('.cli', name);
    values = clickValues(values, name);
    await compare(`after ${name}`);
  }
}

describe('server HTML, resumed page and browser render', () => {
  it(
    'TPL-02, TPL-03, TPL-04, TPL-05, TPL-06, TPL-10, TPL-11: the browser render and the resumed server render show the same markup after any clicks, with matching markers and anchors',
    async () => {
      await assertProperty(
        fc.record({
          spec: arbitraryMarkup(),
          steps: fc.array(fc.nat(30), { minLength: 1, maxLength: 5 }),
        }),
        ({ spec, steps }) => runCase(spec, steps),
        { runs: pageRuns(500) },
      );
      // The property saw both kinds of render and many markers.
      expect(seen.cloned).toBeGreaterThan(0);
      expect(seen.markers).toBeGreaterThan(0);
      // The renders called the helpers that fill, name and keep what a clone holds.
      for (const name of [
        'clone',
        'keepText',
        'putText',
        'fillBranch',
        'fillList',
        'markBlock',
        'place',
      ]) {
        expect(helpers.get(name) ?? 0).toBeGreaterThan(0);
      }
    },
    long,
  );
});

/** A component with a block of one `<tr>` inside `tag` of a table, or in the table when `tag` is `table`. */
function rowsIn(tag: string): ComponentMarkup {
  const row: Piece = { kind: 'element', tag: 'tr', attribute: undefined, children: [] };
  const block: Piece = { kind: 'if', read: 'f', yes: [], no: [row] };
  return {
    a: '',
    b: '',
    f: false,
    g: false,
    items: [],
    body: [
      {
        kind: 'element',
        tag: 'table',
        attribute: undefined,
        children: [
          tag === 'table'
            ? block
            : { kind: 'element', tag, attribute: undefined, children: [block] },
        ],
      },
    ],
  };
}

describe('table parts that the parser wraps', () => {
  // Counterexample, seed 20261209, shrunk by fast-check to a table whose `#if` holds a `<tr>` and
  // nothing else: `<table>#if (f) {} #else {<tr></tr>}</table>`. With a row straight in a table,
  // the server wrote `<table><!--b1:12:1--><tr></tr><!--/b--></table>`. The parser puts the
  // `<tbody>` it implies around the row and the end marker, not around the start marker, so
  // `rangeEnd` found no end marker in the parent of the start. The compiler now reports it as
  // BRM219, and the author writes the `<tbody>`.
  it('TPL-02: a block of rows straight in a table is a compile error', () => {
    const source = printComponent(rowsIn('table'));
    expect(() => prepare('rows', hostSource, { 'Inner.brm': source })).toThrow(
      /<tr> needs a <tbody> around it.*\[BRM219\]/s,
    );
  });

  it.each([
    ['<table>#for (n of items by n) {<td>{n}</td>}</table>', '<td> needs a <tbody> and a <tr>'],
    ['<table>#if (f) {<col>}</table>', '<col> needs a <colgroup>'],
    ['<table><tbody>#for (n of items by n) {<th>{n}</th>}</tbody></table>', '<th> needs a <tr>'],
  ])('%s is a compile error', (markup, message) => {
    const source = `<script>\n  let f = true;\n  let items = [1, 2];\n</script>\n${markup}`;
    expect(() => compile(source, { filename: 'Rows.brm' })).toThrow(message);
  });

  it(
    'the same rows inside a <tbody> keep their markers in one parent',
    async () => {
      prepared = prepare('rows', hostSource, {
        'Inner.brm': printComponent(rowsIn('tbody')),
      });
      (globalThis as { propertyClicks?: number }).propertyClicks = 0;
      opened = await open(prepared, {});
      expect(markerProblems(document.querySelector('.srv')!)).toEqual([]);
    },
    long,
  );
});
