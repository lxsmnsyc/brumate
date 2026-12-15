// A generator of component markup for the page properties of this folder, and its printer. The
// markup has the shapes that cloned templates must keep: text next to inserts, adjacent inserts,
// empty text, `#if` and `#for` first and last in a parent, void and raw text elements, tables
// with their rows and cells in blocks, and attributes that mix static text with inserts.
import * as fc from 'fast-check';

/** The context of a list of pieces: which pieces the parent of the list allows. */
export type Context = 'flow' | 'inline' | 'rows' | 'cells' | 'items' | 'options' | 'text';

export type Piece =
  | { kind: 'text'; value: string }
  | { kind: 'insert'; name: string }
  | { kind: 'void'; tag: 'br' | 'input' | 'hr'; attribute: AttributeSpec | undefined }
  | { kind: 'element'; tag: string; attribute: AttributeSpec | undefined; children: Piece[] }
  | { kind: 'if'; read: string; yes: Piece[]; no: Piece[] | undefined }
  | { kind: 'for'; list: string; item: string; body: Piece[] }
  | { kind: 'key'; read: string; body: Piece[] }
  | { kind: 'switch'; cases: { read: string; body: Piece[] }[]; fallback: Piece[] | undefined };

export interface AttributeSpec {
  name: 'class' | 'title' | 'data-k';
  /** `static` is `name="text"`, `insert` is the value of a name, `mixed` is a template string. */
  form: 'static' | 'insert' | 'mixed';
  read: string;
}

/** The names of the signals that every generated component declares. */
export const textNames = ['a', 'b'] as const;
export const flagNames = ['f', 'g'] as const;
export const listName = 'xs';

/** Values of a text signal at the start. The empty string, a space and `null` (an insert with no text) are on purpose. */
export const textStarts = ['', ' ', 'x', 'y z', null] as const;

export interface ComponentMarkup {
  a: string | null;
  b: string | null;
  f: boolean;
  g: boolean;
  items: number[];
  body: Piece[];
}

function toElement(value: Omit<Extract<Piece, { kind: 'element' }>, 'kind'>): Piece {
  return { kind: 'element', tag: value.tag, attribute: value.attribute, children: value.children };
}

function toVoid(value: Omit<Extract<Piece, { kind: 'void' }>, 'kind'>): Piece {
  return { kind: 'void', tag: value.tag, attribute: value.attribute };
}

function toIf(value: Omit<Extract<Piece, { kind: 'if' }>, 'kind'>): Piece {
  return { kind: 'if', read: value.read, yes: value.yes, no: value.no };
}

function toKey(value: Omit<Extract<Piece, { kind: 'key' }>, 'kind'>): Piece {
  return { kind: 'key', read: value.read, body: value.body };
}

function toSwitch(value: Omit<Extract<Piece, { kind: 'switch' }>, 'kind'>): Piece {
  return { kind: 'switch', cases: value.cases, fallback: value.fallback };
}

const staticTexts = ['x', ' ', 'ab c', ' d ', 'e'];

function arbitraryAttribute(names: string[]): fc.Arbitrary<AttributeSpec | undefined> {
  return fc.option(
    fc.record({
      name: fc.constantFrom('class', 'title', 'data-k'),
      form: fc.constantFrom('static', 'insert', 'mixed'),
      read: fc.constantFrom(...names),
    }),
    { nil: undefined, freq: 3 },
  ) as fc.Arbitrary<AttributeSpec | undefined>;
}

/** Pieces for a context. `names` are the text values in scope, `depth` the blocks left to nest. */
export function arbitraryPieces(
  context: Context,
  names: string[],
  depth: number,
  level: number,
): fc.Arbitrary<Piece[]> {
  const maxLength = depth === 0 ? 2 : 3;
  return fc.array(arbitraryPiece(context, names, depth, level), { maxLength });
}

function arbitraryPiece(
  context: Context,
  names: string[],
  depth: number,
  level: number,
): fc.Arbitrary<Piece> {
  const text = fc.constantFrom(...staticTexts).map((value): Piece => ({ kind: 'text', value }));
  const insert = fc.constantFrom(...names).map((name): Piece => ({ kind: 'insert', name }));
  const attribute = arbitraryAttribute(names);
  const alternatives: fc.Arbitrary<Piece>[] = [];

  // What each context holds: the leaves, the elements and where the blocks fill.
  if (context === 'text') {
    alternatives.push(text, insert);
    return fc.oneof(...alternatives);
  }
  if (context === 'flow' || context === 'inline') {
    alternatives.push(text, insert, insert);
    alternatives.push(
      fc.record({ tag: fc.constant<'br'>('br'), attribute: fc.constant(undefined) }).map(toVoid),
      fc.record({ tag: fc.constant<'input'>('input'), attribute }).map(toVoid),
    );
  }
  if (context === 'flow' && depth > 0) {
    alternatives.push(
      fc
        .record({
          tag: fc.constantFrom('div', 'section', 'span', 'b'),
          attribute,
          children: arbitraryPieces('flow', names, depth - 1, level + 1),
        })
        .map(toElement),
      fc
        .record({
          tag: fc.constant('p'),
          attribute,
          children: arbitraryPieces('inline', names, depth - 1, level + 1),
        })
        .map(toElement),
      fc
        .record({
          tag: fc.constant('ul'),
          attribute,
          children: arbitraryPieces('items', names, depth - 1, level + 1),
        })
        .map(toElement),
      fc
        .record({
          tag: fc.constant('table'),
          attribute,
          children: arbitraryTable(names, depth - 1, level + 1),
        })
        .map(toElement),
      fc
        .record({
          tag: fc.constant('select'),
          attribute,
          children: arbitraryPieces('options', names, depth - 1, level + 1),
        })
        .map(toElement),
      fc
        .record({
          tag: fc.constant('textarea'),
          attribute: fc.constant(undefined),
          // Its value that changes is its whole content (BRM153), or static text.
          children: fc.oneof(
            fc.constant<Piece[]>([]),
            arbitraryPiece('text', names, 0, level + 1).map((piece): Piece[] => [piece]),
          ),
        })
        .map(toElement),
    );
  }
  if (context === 'inline' && depth > 0) {
    alternatives.push(
      fc
        .record({
          tag: fc.constantFrom('span', 'b'),
          attribute,
          children: arbitraryPieces('inline', names, depth - 1, level + 1),
        })
        .map(toElement),
    );
  }
  if (context === 'items') {
    alternatives.push(
      fc
        .record({
          tag: fc.constant('li'),
          attribute,
          children: arbitraryPieces('flow', names, Math.max(0, depth - 1), level + 1),
        })
        .map(toElement),
    );
  }
  if (context === 'rows') {
    alternatives.push(
      fc
        .record({
          tag: fc.constant('tr'),
          attribute,
          children: arbitraryPieces('cells', names, Math.max(0, depth - 1), level + 1),
        })
        .map(toElement),
    );
  }
  if (context === 'cells') {
    alternatives.push(
      fc
        .record({
          tag: fc.constantFrom('td', 'th'),
          attribute,
          children: arbitraryPieces('flow', names, Math.max(0, depth - 1), level + 1),
        })
        .map(toElement),
    );
  }
  if (context === 'options') {
    alternatives.push(
      fc
        .record({
          tag: fc.constant('option'),
          attribute: fc.constant(undefined),
          children: fc.array(arbitraryPiece('text', names, 0, level + 1), { maxLength: 2 }),
        })
        .map(toElement),
    );
  }

  // Blocks go where the context holds more than one thing. A block holds the same context.
  if (depth > 0 && level < 3) {
    const item = `i${level}`;
    const inner = arbitraryPieces(context, names, depth - 1, level + 1);
    alternatives.push(
      fc
        .record({
          read: fc.constantFrom('f', 'g', '!f', '!g'),
          yes: inner,
          no: fc.option(inner, { nil: undefined }),
        })
        .map(toIf),
      fc.record({ read: fc.constantFrom(...names), body: inner }).map(toKey),
      fc
        .record({
          cases: fc.array(fc.record({ read: fc.constantFrom('f', 'g'), body: inner }), {
            minLength: 1,
            maxLength: 2,
          }),
          fallback: fc.option(inner, { nil: undefined }),
        })
        .map(toSwitch),
      fc
        .record({
          body: arbitraryPieces(context, [...names, item], depth - 1, level + 1),
        })
        .map(({ body }): Piece => ({ kind: 'for', list: listName, item, body })),
    );
  }
  return fc.oneof(...alternatives);
}

/**
 * Children of a table: rows in a section. Rows straight in the table get an implied `<tbody>`
 * from the parser of a page but not from happy-dom's `<template>`, so they cannot be compared
 * here, and a block of them splits its markers (see `arbitraryRowsInTable` and the pinned case).
 */
function arbitraryTable(names: string[], depth: number, level: number): fc.Arbitrary<Piece[]> {
  const section = fc
    .record({
      tag: fc.constantFrom('tbody', 'thead'),
      children: arbitraryPieces('rows', names, depth, level),
    })
    .map(({ tag, children }): Piece => ({ kind: 'element', tag, attribute: undefined, children }));
  return fc.array(section, { minLength: 1, maxLength: 2 });
}

/** A table whose rows are in a block that is straight in the `<table>`, with no section. */
export function arbitraryRowsInTable(): fc.Arbitrary<Piece[]> {
  const names = ['a', 'b'];
  const rows = arbitraryPieces('rows', names, 1, 1);
  const block = fc.oneof(
    fc
      .record({
        read: fc.constantFrom('f', 'g'),
        yes: rows.filter((pieces) => pieces.some((piece) => piece.kind === 'element')),
      })
      .map(({ read, yes }): Piece => ({ kind: 'if', read, yes, no: undefined })),
    rows
      .filter((pieces) => pieces.some((piece) => piece.kind === 'element'))
      .map((body): Piece => ({ kind: 'for', list: listName, item: 'i0', body })),
  );
  return fc
    .array(block, { minLength: 1, maxLength: 1 })
    .map((children): Piece[] => [
      { kind: 'element', tag: 'table', attribute: undefined, children },
    ]);
}

export function arbitraryMarkup(): fc.Arbitrary<ComponentMarkup> {
  return fc.record({
    a: fc.constantFrom(...textStarts),
    b: fc.constantFrom(...textStarts),
    f: fc.boolean(),
    g: fc.boolean(),
    items: fc.uniqueArray(fc.integer({ min: 0, max: 9 }), { maxLength: 3 }),
    body: arbitraryPieces('flow', ['a', 'b', 'c'], 3, 0),
  });
}

function printAttribute(attribute: AttributeSpec | undefined): string {
  if (!attribute) {
    return '';
  }
  const { name, form, read } = attribute;
  if (form === 'static') {
    return ` ${name}="s"`;
  }
  return form === 'insert' ? ` ${name}=(${read})` : ` ${name}=(\`s \${${read}} t\`)`;
}

/** A block after text needs a space, or the `#` is part of the text. */
function blockGap(before: string): string {
  return /[\w ]$/.test(before) ? ' ' : '';
}

/** Form controls need a label, or the compiler warns. */
function labelled(tag: string): string {
  return tag === 'input' || tag === 'select' || tag === 'textarea' ? ' aria-label="l"' : '';
}

/** Prints pieces as `.brm` markup, with no whitespace that the pieces do not hold. */
export function printPieces(pieces: Piece[]): string {
  let out = '';
  for (const piece of pieces) {
    switch (piece.kind) {
      case 'text': {
        out += piece.value;
        break;
      }
      case 'insert': {
        out += `{${piece.name}}`;
        break;
      }
      case 'void': {
        out += `<${piece.tag}${printAttribute(piece.attribute)}${labelled(piece.tag)}>`;
        break;
      }
      case 'element': {
        out += `<${piece.tag}${printAttribute(piece.attribute)}${labelled(piece.tag)}>${printPieces(piece.children)}</${piece.tag}>`;
        break;
      }
      case 'if': {
        out += `${blockGap(out)}#if (${piece.read}) {${printPieces(piece.yes)}}`;
        if (piece.no) {
          out += ` #else {${printPieces(piece.no)}}`;
        }
        break;
      }
      case 'key': {
        out += `${blockGap(out)}#key (${piece.read}) {${printPieces(piece.body)}}`;
        break;
      }
      case 'switch': {
        out += `${blockGap(out)}#switch {`;
        for (const branch of piece.cases) {
          out += `#case (${branch.read}) {${printPieces(branch.body)}}`;
        }
        if (piece.fallback) {
          out += `#default {${printPieces(piece.fallback)}}`;
        }
        out += '}';
        break;
      }
      case 'for': {
        out += `${blockGap(out)}#for (${piece.item} of ${piece.list} by ${piece.item}) {${printPieces(piece.body)}}`;
        break;
      }
    }
  }
  return out;
}

/** Buttons that change each signal, so every insert and block updates. */
export const buttons = [
  'inc-a',
  'inc-b',
  'clear-a',
  'toggle-f',
  'toggle-g',
  'add-xs',
  'pop-xs',
] as const;

/** The source of the component: the values at the start, the buttons, the markup and a trailer that reads every name. */
export function printComponent(spec: ComponentMarkup): string {
  const lines = [
    '<script>',
    "  import { $signal } from 'brumate/signals';",
    `  let a = $signal<string | null>(${JSON.stringify(spec.a)});`,
    `  let b = $signal<string | null>(${JSON.stringify(spec.b)});`,
    `  let f = $signal(${spec.f});`,
    `  let g = $signal(${spec.g});`,
    `  let xs = $signal<number[]>([${spec.items.join(', ')}]);`,
    // A value that no signal changes, which a render writes once.
    '  const c = String(1 + (globalThis as any).propertyClicks * 0);',
    '</script>',
    ...[
      ['inc-a', "a = (a ?? '') + 'k'"],
      ['inc-b', "b = (b ?? '') + 'm'"],
      ['clear-a', 'a = null'],
      ['toggle-f', 'f = !f'],
      ['toggle-g', 'g = !g'],
      ['add-xs', 'xs = [...xs, xs.length + 20]'],
      ['pop-xs', 'xs = xs.slice(0, -1)'],
    ].map(
      ([name, action]) =>
        // The count tells a test that the handler ran, so it waits for exactly that.
        `<button class="${name}" onClick=(() => { ${action}; (globalThis as any).propertyClicks++; })>${name}</button>`,
    ),
    // The trailer reads every name once, so the source compiles with no warning.
    '<output class="all">{a}|{b}|{f}|{g}|{xs.length}|{c}</output>',
    `<div class="body">${printPieces(spec.body)}</div>`,
    '',
  ];
  return lines.join('\n');
}

/** The page that shows the component from the server and, after a click, from the browser. */
export const hostSource: string = [
  '<script>',
  "  import { $signal } from 'brumate/signals';",
  "  import Inner from './Inner.brm';",
  '  let on = $signal(false);',
  '</script>',
  '<button class="show" onClick=(() => { on = true; (globalThis as any).propertyClicks++; })>Show</button>',
  '<section class="srv"><Inner /></section>',
  '<section class="cli">',
  '  #if (on) {',
  '    <Inner />',
  '  }',
  '</section>',
  '',
].join('\n');

/** The values of the signals of a generated component. */
export interface Values {
  a: string | null;
  b: string | null;
  f: boolean;
  g: boolean;
  xs: number[];
}

export function startValues(spec: ComponentMarkup): Values {
  return { a: spec.a, b: spec.b, f: spec.f, g: spec.g, xs: [...spec.items] };
}

/** The values after a click on a button, as its handler writes them. */
export function clickValues(values: Values, button: (typeof buttons)[number]): Values {
  const next = { ...values, xs: [...values.xs] };
  switch (button) {
    case 'inc-a': {
      next.a = `${values.a ?? ''}k`;
      break;
    }
    case 'inc-b': {
      next.b = `${values.b ?? ''}m`;
      break;
    }
    case 'clear-a': {
      next.a = null;
      break;
    }
    case 'toggle-f': {
      next.f = !values.f;
      break;
    }
    case 'toggle-g': {
      next.g = !values.g;
      break;
    }
    case 'add-xs': {
      next.xs = [...values.xs, values.xs.length + 20];
      break;
    }
    case 'pop-xs': {
      next.xs = values.xs.slice(0, -1);
      break;
    }
  }
  return next;
}

/**
 * The text that the user reads in the markup, from the spec and the values alone, with no
 * whitespace: what the semantics of the blocks and inserts give, not what any render writes.
 */
export function expectedText(
  pieces: Piece[],
  values: Values,
  scope: Record<string, string> = {},
): string {
  const read = (name: string): string => {
    if (name in scope) {
      return scope[name]!;
    }
    if (name === 'c') {
      return '1';
    }
    return String(name === 'a' ? (values.a ?? '') : (values.b ?? ''));
  };
  const condition = (name: string): boolean =>
    name.startsWith('!') ? !values[name.slice(1) as 'f' | 'g'] : values[name as 'f' | 'g'];
  let out = '';
  for (const piece of pieces) {
    switch (piece.kind) {
      case 'text': {
        out += piece.value;
        break;
      }
      case 'insert': {
        out += read(piece.name);
        break;
      }
      case 'void': {
        break;
      }
      case 'element': {
        out += expectedText(piece.children, values, scope);
        break;
      }
      case 'if': {
        out += expectedText(condition(piece.read) ? piece.yes : (piece.no ?? []), values, scope);
        break;
      }
      case 'key': {
        out += expectedText(piece.body, values, scope);
        break;
      }
      case 'switch': {
        const hit = piece.cases.find((branch) => condition(branch.read));
        out += expectedText(hit ? hit.body : (piece.fallback ?? []), values, scope);
        break;
      }
      case 'for': {
        for (const item of values.xs) {
          out += expectedText(piece.body, values, { ...scope, [piece.item]: String(item) });
        }
        break;
      }
    }
  }
  return out.replaceAll(/\s+/g, '');
}
