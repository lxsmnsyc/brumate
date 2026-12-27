// Cloned templates of the markup that the browser renders. A render whose markup is one string
// of static HTML, attributes, the content of elements, and anchors compiles to a `<template>`
// that it clones, and writes the elements that it marks. The rest renders HTML.
import type { Markup, SFCFile } from '../ast.ts';
import { blockBodies } from '../plan.ts';
import type { Emitter, Level, Part, Settled } from './markup.ts';

const contexts = new WeakMap<SFCFile, Map<object, string | undefined>>();

/**
 * `svg` or `math` when the elements around a body, or around the children of a component, put
 * its markup in SVG or MathML, which HTML that the browser parses there would find at run time.
 * `owner` is the body, or the component or dynamic tag that the children belong to.
 */
export function foreignContext(file: SFCFile, owner: object | undefined): string | undefined {
  if (!owner) {
    return undefined;
  }
  let found = contexts.get(file);
  if (!found) {
    found = new Map();
    contexts.set(file, found);
    const map = found;
    const walk = (nodes: Markup[], around: string | undefined): void => {
      for (const node of nodes) {
        switch (node.kind) {
          case 'element': {
            const tag = node.tag.toLowerCase();
            let inside = around;
            if (tag === 'svg' || tag === 'math') {
              inside = tag;
            } else if (tag === 'foreignobject') {
              inside = undefined;
            }
            walk(node.children, inside);
            break;
          }
          case 'component':
          case 'dynamic':
            map.set(node, around);
            walk(node.children, around);
            break;
          case 'fragment':
            walk(node.children, around);
            break;
          case 'text':
          case 'insert':
          case 'listener':
            break;
          default:
            for (const body of blockBodies(node)) {
              map.set(body, around);
              walk(body.children, around);
            }
        }
      }
    };
    walk(file.children, undefined);
  }
  return found.get(owner);
}

/** What a render writes on an element of its clone. */
export type Write =
  /** `named`: an element inside it has handlers and no anchor, and finds the scope from it. */
  | { kind: 'anchor'; scope: string; anchor: number; named?: boolean }
  /** `promise`: the scope of a value that can be a promise, which is written once it settles. */
  | { kind: 'attribute'; name: string; value: string; settled?: Settled; promise?: string }
  | {
      kind: 'content';
      value: string;
      at?: string;
      settled?: Settled;
      promise?: string;
      /** The value is a list of the pieces of the text of a `<textarea>` or a `<title>`. */
      text?: true;
    }
  /** A text insert, whose place in the clone a marked comment holds. */
  | { kind: 'text'; scope: string; anchor: number; value: string; at?: string; promise?: string }
  /** A text insert at the end of the marked element, which needs no comment. */
  | { kind: 'last'; scope: string; anchor: number; value: string; at?: string; promise?: string }
  /** A nested block, whose start comment the clone marks, and which a call fills. */
  | { kind: 'block'; scope: string; anchor: number; order?: number }
  /** A child component or a dynamic tag, which renders in the place of a marked comment. */
  /** `order`: how many code parts of the markup come before it, to keep portals in order. */
  | { kind: 'component'; call: string; settled?: Settled; order?: number }
  /** The attributes of spreads on the marked element, and then its `b-on`. */
  | { kind: 'call'; call: string; promise?: string }
  /** A comment whose data names a scope, such as the start of an item, `i` and the scope. */
  | { kind: 'comment'; data: string }
  /** A value with no markers around it, which renders in the place of a marked comment. */
  | { kind: 'put'; value: string; at?: string; settled?: Settled; promise?: string }
  /** The start comment of a block whose markup is in the template, which the scope keeps. */
  | { kind: 'marker'; scope: string; anchor: number; suffix: string };

export interface ClonedTemplate {
  /** `svg` or `math` when the markup starts with an element of SVG or MathML outside one. */
  foreign?: string;
  /** An element at the top has a name that HTML and SVG share, such as `a`. */
  ambiguous?: boolean;
  /**
   * The static HTML of the template. Each element that the render writes has `b-x` with its
   * index, which the browser reads, and removes, when it parses the template. A text insert is
   * a comment, `<!--x` and its index, which the clone replaces with a text node.
   */
  html: string;
  /** Whether the insert of a clone indexes its markers and starts its `<template>` elements. */
  indexed?: true;
  /** The writes on the marked elements, by their index. */
  writes: Write[][];
}

const ATTRIBUTE = /^\$\$b\.attribute\(("(?:[^"\\]|\\.)*"), ([\s\S]*)\)$/;
// A class that a condition adds to others, `cond ? " name" : ""`, with no character references.
const CLASS_TOKEN = /^\(\(([\s\S]*)\) \? " ([^"\\&<>]+)" : ""\)$/;

/**
 * The static classes of a `class` with code in its quotes, and the calls that add the classes
 * that conditions add, when each piece of code is such a condition and no static class follows
 * one, so the classes keep their order. `parts` are the parts of
 * the value after its static `prefix`, up to its closing quote.
 */
function classTokens(parts: Part[], prefix: string): { text: string; calls: string[] } | undefined {
  let text = prefix;
  const calls: string[] = [];
  for (const part of parts) {
    if ('static' in part) {
      // `classList.add` puts a class last, so a class after a condition cannot go in the template.
      if (calls.length > 0 && part.static.trim() !== '') {
        return undefined;
      }
      text += part.static;
      continue;
    }
    const token = CLASS_TOKEN.exec(part.code);
    if (!token) {
      return undefined;
    }
    const names: string[] = [];
    for (const name of token[2]!.trim().split(/\s+/)) {
      names.push(JSON.stringify(name));
    }
    calls.push(`(${token[1]}) && $$m.classList.add(${names.join(', ')})`);
  }
  return /[&<>"]/.test(text) ? undefined : { text: text.trim().replace(/\s+/g, ' '), calls };
}

// An attribute that a condition adds, with a value that has no character references.
const CONDITIONAL = /^\(\(([\s\S]*)\) \? " ([\w:-]+)=\\"([^"\\&]*)\\"" : ""\)$/;
// The spreads of an element, and its `b-on` with the handlers of the spreads.
const SPREAD = /^\$\$b\.(spread|onAttribute)\(([\s\S]*)\)$/;
// `$$b.insert(value)`, or `$$b.insert(value, undefined, scope)`, whose value can be children or
// a template, which render where they are inserted with the contexts of the scope.
const INSERT = /^\$\$b\.insert\(([\s\S]*?)(?:, undefined, ([\w$.]+))?\)$/;
// A scope ID: of a scope that the render makes, or of an instance, such as the parent of children.
const SCOPE = /^\$\$(?:s\d+|s\d+\.id|p\.id)$/;
const ANCHOR_START = ' b-b="';
const ANCHOR_END = /^:(\d+)"/;
const TEXT_START = '<!--t';
const TEXT_END = /^:(\d+)-->/;
const TEXT_CLOSE = '<!--/t-->';
const BLOCK_START = '<!--b';
const COMPONENT = /^\$\$b\.component\(/;
const DYNAMIC = /^\$\$b\.dynamic\(/;
// The nodes of a block that renders where it is.
const NODES = /^\$\$b\.nodes\(([\s\S]*)\)$/;
// The rest of the start comment of a block: `:anchor`, maybe `:index`, and `-->`.
const MARKER_END = /^:(\d+)((?::-?\d+)?)-->/;
const BLOCK_END = /^:(\d+)(?::-1)?--><!--\/b-->/;

const VOID = /^(?:area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;

/** Elements of SVG and of MathML that HTML has no element of its own for. */
const SVG_ONLY = new Set(
  'animate animatemotion animatetransform circle clippath defs desc ellipse feblend fecolormatrix fecomponenttransfer fecomposite feconvolvematrix fediffuselighting fedisplacementmap fedistantlight fedropshadow feflood fefunca fefuncb fefuncg fefuncr fegaussianblur feimage femerge femergenode femorphology feoffset fepointlight fespecularlighting fespotlight fetile feturbulence filter foreignobject g image line lineargradient marker mask metadata mpath path pattern polygon polyline radialgradient rect stop switch symbol text textpath tspan use view'.split(
    ' ',
  ),
);
/** Elements that HTML and SVG both have, which the parser puts in the namespace of the place. */
const AMBIGUOUS = new Set(['a', 'script', 'style', 'title']);
const MATH_ONLY = new Set(
  'annotation maction menclose merror mfenced mfrac mi mmultiscripts mn mo mover mpadded mphantom mroot mrow ms mspace msqrt mstyle msub msubsup msup mtable mtd mtext mtr munder munderover semantics'.split(
    ' ',
  ),
);

/** Elements whose content is text that the parser keeps as it is, or that hold no markup. */
const RAW_TEXT = /^(?:script|style|textarea|title|template|noscript|xmp|iframe|noembed|noframes)$/;

/**
 * Follows HTML as it is written, so the template knows where each element starts and whether it
 * is in a start tag. Quoted attribute values and comments can hold `<` and `>`.
 */
class Reader {
  html = '';
  /** In the start tag of `element`, before its `>`. */
  inTag = false;
  /** The start tag of `element` ended last, with nothing after it yet. */
  justOpened = false;
  /** The number of the element that started last, in the order of the markup. */
  element = -1;
  /** Where its start tag can take another attribute: after its name. */
  nameEnd = -1;
  /** Whether the element that started last has a raw text content, such as a `<textarea>`. */
  raw = false;
  /** The name of the element that started last, and where its content starts in `html`. */
  rawTag = '';
  contentAt = 0;
  /** The elements that are open, innermost last. */
  readonly open: number[] = [];
  /** The element around each element, by their numbers. */
  readonly parents = new Map<number, number | undefined>();
  /** The elements whose start tags have a `b-on`. */
  readonly handled = new Set<number>();
  /** The name of the attribute that the start tag is in. */
  private attribute = '';
  /** The tag names of the elements, by their numbers. */
  private readonly names = new Map<number, string>();
  /** `svg` or `math` when the first element at the top is of SVG or MathML only. */
  foreign: string | undefined;
  /** An element at the top has a name that HTML and SVG share, so its namespace is its place's. */
  ambiguous = false;
  private top = true;

  /** `svg` or `math` when the open elements put what comes next in SVG or MathML. */
  foreignHere(): string | undefined {
    for (let at = this.open.length - 1; at >= 0; at--) {
      const name = this.names.get(this.open[at]!);
      if (name === 'foreignobject') {
        return undefined;
      }
      if (name === 'svg' || name === 'math') {
        return name;
      }
    }
    return this.foreign;
  }
  /** Where the start tag of each element can take another attribute, by its number. */
  private readonly ends = new Map<number, number>();
  private state: 'text' | 'open' | 'name' | 'tag' | 'quote' | 'close' | 'comment' = 'text';

  /** In a quoted attribute value. */
  get inQuote(): boolean {
    return this.state === 'quote';
  }
  private quote = '';
  private name = '';

  append(text: string): void {
    for (const char of text) {
      const at = this.html.length;
      this.html += char;
      switch (this.state) {
        case 'text':
          if (char === '<') {
            this.state = 'open';
          } else {
            this.justOpened = false;
          }
          break;
        case 'open':
          if (/[a-zA-Z]/.test(char)) {
            this.state = 'name';
            this.name = char;
            this.nameEnd = at + 1;
            this.raw = false;
            this.element++;
            this.parents.set(this.element, this.open.at(-1));
            this.attribute = '';
            this.inTag = true;
            this.justOpened = false;
          } else if (char === '/') {
            this.state = 'close';
            this.justOpened = false;
          } else if (char === '!') {
            this.state = 'comment';
            this.justOpened = false;
          } else {
            this.state = 'text';
          }
          break;
        case 'name':
          if (/[\w-]/.test(char)) {
            this.name += char;
            this.nameEnd = at + 1;
            break;
          }
          this.state = 'tag';
          this.named();
          this.tag(char);
          break;
        case 'tag':
          this.tag(char);
          break;
        case 'quote':
          if (char === this.quote) {
            this.state = 'tag';
          }
          break;
        case 'close':
          if (char === '>') {
            this.state = 'text';
            this.raw = false;
            this.open.pop();
          }
          break;
        case 'comment':
          if (this.html.endsWith('-->')) {
            this.state = 'text';
          }
          break;
      }
    }
  }

  /** The name of the element that started last is read. */
  private named(): void {
    const name = this.name.toLowerCase();
    this.names.set(this.element, name);
    if (this.open.length === 0 && AMBIGUOUS.has(name)) {
      this.ambiguous = true;
    }
    if (this.top && this.open.length === 0) {
      this.top = false;
      if (SVG_ONLY.has(name)) {
        this.foreign = 'svg';
      } else if (MATH_ONLY.has(name)) {
        this.foreign = 'math';
      }
    }
  }

  private tag(char: string): void {
    if (char === '"' || char === "'") {
      this.quote = char;
      this.state = 'quote';
      this.attribute = '';
    } else if (char === '=') {
      if (this.attribute === 'b-on') {
        this.handled.add(this.element);
      }
      this.attribute = '';
    } else if (/[\s/]/.test(char)) {
      this.attribute = '';
    } else if (char !== '>') {
      this.attribute += char;
    }
    if (char === '>') {
      this.state = 'text';
      this.inTag = false;
      this.justOpened = true;
      this.raw = RAW_TEXT.test(this.name.toLowerCase());
      this.rawTag = this.name.toLowerCase();
      this.contentAt = this.html.length;
      this.ends.set(this.element, this.nameEnd);
      if (!VOID.test(this.name) && !this.html.endsWith('/>')) {
        this.open.push(this.element);
      }
    }
  }

  /** Takes back the start of an attribute, such as `b-b="`, or of a comment, such as `<!--t`. */
  takeBack(text: string, state: 'tag' | 'text'): void {
    this.html = this.html.slice(0, -text.length);
    this.state = state;
  }

  /** Writes text into the start tag of an element, after its name: of the one that started last. */
  insertIntoTag(text: string, element = this.element): void {
    const at = element === this.element ? this.nameEnd : this.ends.get(element)!;
    this.html = this.html.slice(0, at) + text + this.html.slice(at);
    // The start tags after it move along.
    for (const [other, end] of this.ends) {
      if (end >= at && other !== element) {
        this.ends.set(other, end + text.length);
      }
    }
    if (element === this.element || this.nameEnd > at) {
      this.nameEnd += text.length;
    }
    this.ends.set(element, element === this.element ? this.nameEnd : at + text.length);
  }
}

/** The template of a render's parts, or undefined when its markup needs HTML. */
export function clonedTemplate(
  parts: readonly Part[],
  filled?: (scope: string, anchor: number) => boolean,
  around?: string,
): ClonedTemplate | undefined {
  const reader = new Reader();
  reader.foreign = around;
  const writes: Write[][] = [];
  /** The index of each marked element, by its number in the order of the markup. */
  const marks = new Map<number, number>();
  function add(write: Write, element = reader.element): void {
    let index = marks.get(element);
    if (index === undefined) {
      index = writes.length;
      marks.set(element, index);
      writes.push([]);
      reader.insertIntoTag(` b-x="${index}"`, element);
    }
    writes[index]!.push(write);
  }
  const list = [...parts];
  // The number of code parts before each part.
  const ordinals: number[] = [];
  let codes = 0;
  for (const part of list) {
    ordinals.push(codes);
    codes += 'code' in part ? 1 : 0;
  }
  for (let index = 0; index < list.length; index++) {
    const part = list[index]!;
    if ('static' in part) {
      reader.append(part.static);
      continue;
    }
    const code = part.code;
    const next = list[index + 1];
    const nextStatic = next && 'static' in next ? next.static : undefined;
    const attribute = ATTRIBUTE.exec(code);
    if (attribute && reader.inTag) {
      add({
        kind: 'attribute',
        name: attribute[1]!,
        value: attribute[2]!,
        settled: part.settled,
        promise: part.promise,
      });
      continue;
    }
    const spread = SPREAD.exec(code);
    if (spread && reader.inTag) {
      // The values of a spread that can be promises are written once they settle.
      if (spread[1] === 'spread' && part.promise) {
        add({
          kind: 'call',
          call: `$$b.fillSpread($$q, $$m, ${spread[2]})`,
          promise: part.promise,
        });
      } else {
        add({
          kind: 'call',
          call: `$$b.${spread[1] === 'spread' ? 'setSpread' : 'setOn'}($$m, ${spread[2]})`,
        });
      }
      reader.handled.add(reader.element);
      continue;
    }
    const insert = INSERT.exec(code);
    // The only content of an element, which can be the text of a `<textarea>`.
    // A void element, such as an `<input>`, ends with its start tag, so the insert is after it.
    const holder = reader.open.at(-1);
    if (insert && reader.justOpened && holder === reader.element && nextStatic?.startsWith('</')) {
      add({
        kind: 'content',
        value: insert[1]!,
        at: insert[2],
        settled: part.settled,
        promise: part.promise,
      });
      continue;
    }
    // Text and values in a `<textarea>` or a `<title>`, up to its end tag, as one text.
    if (
      insert &&
      !reader.inTag &&
      reader.raw &&
      holder === reader.element &&
      /^(?:textarea|title)$/.test(reader.rawTag) &&
      !part.promise &&
      !part.settled
    ) {
      const pieces: string[] = [];
      const before = reader.html.slice(reader.contentAt);
      // Character references and tags in the text would need the parser.
      let valid = !/[&<]/.test(before);
      if (before) {
        pieces.push(JSON.stringify(before));
      }
      let at = index;
      let rest: string | undefined;
      for (; valid && at < list.length; at++) {
        const piece = list[at]!;
        if ('code' in piece) {
          const found = INSERT.exec(piece.code);
          valid = found !== null && !piece.promise && !piece.settled;
          if (valid) {
            pieces.push(found![1]!);
          }
          continue;
        }
        const close = piece.static.indexOf('</');
        const text = close === -1 ? piece.static : piece.static.slice(0, close);
        valid = !/[&<]/.test(text);
        if (text) {
          pieces.push(JSON.stringify(text));
        }
        if (close !== -1) {
          rest = piece.static.slice(close);
          break;
        }
      }
      if (valid && rest !== undefined) {
        // A slice by `-0` would empty the HTML, so a value first takes nothing back.
        if (before) {
          reader.takeBack(before, 'text');
        }
        list[at] = { static: rest };
        add({ kind: 'content', value: `[${pieces.join(', ')}]`, text: true });
        index = at - 1;
        continue;
      }
    }
    // A text insert: `<!--t`, the scope, `:anchor-->`, the value, then `<!--/t-->`.
    const textEnd = nextStatic === undefined ? null : TEXT_END.exec(nextStatic);
    const value = list[index + 2];
    const close = list[index + 3];
    const textInsert = value && 'code' in value ? INSERT.exec(value.code) : null;
    if (
      SCOPE.test(code) &&
      reader.html.endsWith(TEXT_START) &&
      textEnd &&
      nextStatic!.length === textEnd[0].length &&
      textInsert &&
      close &&
      'static' in close &&
      close.static.startsWith(TEXT_CLOSE)
    ) {
      reader.takeBack(TEXT_START, 'text');
      const rest = close.static.slice(TEXT_CLOSE.length);
      const parent = reader.open.at(-1);
      // At the end of its element, the clone appends the text node to the element.
      if (rest.startsWith('</') && parent !== undefined) {
        add(
          {
            kind: 'last',
            scope: code,
            anchor: Number(textEnd[1]),
            value: textInsert[1]!,
            at: textInsert[2],
            promise: (value as { promise?: string }).promise,
          },
          parent,
        );
        list[index + 3] = { static: rest };
        index += 2;
        continue;
      }
      const mark = writes.length;
      writes.push([
        {
          kind: 'text',
          scope: code,
          anchor: Number(textEnd[1]),
          value: textInsert[1]!,
          at: textInsert[2],
          promise: (value as { promise?: string }).promise,
        },
      ]);
      // One comment, so the static text around it stays apart when the template is parsed. The
      // clone puts a text node in its place, which it keeps.
      reader.append(`<!--x${mark}-->`);
      list[index + 3] = { static: close.static.slice(TEXT_CLOSE.length) };
      index += 2;
      continue;
    }
    // A child component, which renders where it is, after the elements before it.
    if (COMPONENT.test(code) && !reader.inTag && !reader.raw) {
      const mark = writes.length;
      writes.push([
        {
          kind: 'component',
          call: code.replace(COMPONENT, '$$$$b.componentNodes('),
          settled: part.settled,
          order: ordinals[index],
        },
      ]);
      reader.append(`<!--x${mark}-->`);
      continue;
    }
    // A block that renders where it is, whose nodes go in the place of a comment.
    const nodes = NODES.exec(code);
    if (nodes && !reader.inTag && !reader.raw) {
      const mark = writes.length;
      writes.push([
        { kind: 'component', call: nodes[1]!, settled: part.settled, order: ordinals[index] },
      ]);
      reader.append(`<!--x${mark}-->`);
      continue;
    }
    // A dynamic tag, which builds its element where it is.
    if (DYNAMIC.test(code) && !reader.inTag && !reader.raw) {
      const mark = writes.length;
      const foreign = reader.foreignHere();
      const call = foreign
        ? code.replace(DYNAMIC, `$$$$b.foreignNodes(${JSON.stringify(foreign)}, `)
        : code.replace(DYNAMIC, '$$$$b.dynamicNodes(');
      writes.push([{ kind: 'component', call, order: ordinals[index] }]);
      reader.append(`<!--x${mark}-->`);
      continue;
    }
    // A nested block with nothing in it yet: `<!--b`, the scope, `:anchor-->`, `<!--/b-->`.
    const blockEnd = nextStatic === undefined ? null : BLOCK_END.exec(nextStatic);
    // A block that no call fills, such as a `#client`, keeps its markers, which are not empty
    // once it renders.
    if (
      SCOPE.test(code) &&
      reader.html.endsWith(BLOCK_START) &&
      blockEnd &&
      (!filled || filled(code, Number(blockEnd[1])))
    ) {
      reader.takeBack(BLOCK_START, 'text');
      const mark = writes.length;
      writes.push([
        { kind: 'block', scope: code, anchor: Number(blockEnd[1]), order: ordinals[index] },
      ]);
      reader.append(`<!--x${mark}--><!--/b-->`);
      list[index + 1] = { static: nextStatic!.slice(blockEnd[0].length) };
      continue;
    }
    // The start of a block whose markup follows in the template, such as of a dynamic tag.
    const marker = nextStatic === undefined ? null : MARKER_END.exec(nextStatic);
    if (SCOPE.test(code) && !reader.inTag && reader.html.endsWith(BLOCK_START) && marker) {
      reader.takeBack(BLOCK_START, 'text');
      const mark = writes.length;
      writes.push([{ kind: 'marker', scope: code, anchor: Number(marker[1]), suffix: marker[2]! }]);
      reader.append(`<!--x${mark}-->`);
      list[index + 1] = { static: nextStatic!.slice(marker[0].length) };
      continue;
    }
    const end = nextStatic === undefined ? null : ANCHOR_END.exec(nextStatic);
    if (SCOPE.test(code) && reader.inTag && reader.html.endsWith(ANCHOR_START) && end) {
      reader.takeBack(ANCHOR_START, 'tag');
      add({ kind: 'anchor', scope: code, anchor: Number(end[1]) });
      list[index + 1] = { static: nextStatic!.slice(end[0].length) };
      continue;
    }
    // A comment that names a scope, such as `<!--i`, the scope, `-->`, or `<!--q3:`, the scope.
    const named = /<!--([a-zA-Z](?:\d+:)?)$/.exec(reader.html);
    if (SCOPE.test(code) && named && nextStatic?.startsWith('-->')) {
      reader.takeBack(named[0], 'text');
      const mark = writes.length;
      writes.push([{ kind: 'comment', data: `${JSON.stringify(named[1])} + ${code}` }]);
      reader.append(`<!--x${mark}-->`);
      list[index + 1] = { static: nextStatic.slice(3) };
      continue;
    }
    // A value in quotes, such as `b-v="`, the scope, `"`.
    const quoted = / ([^\s"'=<>/]+)="$/.exec(reader.html);
    if (reader.inQuote && quoted && nextStatic?.startsWith('"')) {
      reader.takeBack(quoted[0], 'tag');
      add({ kind: 'attribute', name: JSON.stringify(quoted[1]), value: code });
      list[index + 1] = { static: nextStatic.slice(1) };
      continue;
    }
    // A value in quotes with static text and code, such as `class="bar`, a class that a condition
    // adds, `"`. The code gives HTML, so the whole attribute is parsed.
    const mixed = / ([^\s"'=<>/]+)="([^"]*)$/.exec(reader.html);
    if (reader.inQuote && mixed) {
      const pieces = [JSON.stringify(mixed[0])];
      let at = index;
      let closed = false;
      // The static text of the value before its closing quote.
      let tail = '';
      for (; at < list.length; at++) {
        const piece = list[at]!;
        if ('code' in piece) {
          pieces.push(`(${piece.code})`);
          continue;
        }
        const quote = piece.static.indexOf('"');
        if (quote === -1) {
          pieces.push(JSON.stringify(piece.static));
          continue;
        }
        pieces.push(JSON.stringify(piece.static.slice(0, quote + 1)));
        tail = piece.static.slice(0, quote);
        list[at] = { static: piece.static.slice(quote + 1) };
        closed = true;
        break;
      }
      if (closed) {
        reader.takeBack(mixed[0], 'tag');
        const classes =
          mixed[1] === 'class'
            ? classTokens([...list.slice(index, at), { static: tail }], mixed[2]!)
            : undefined;
        if (classes) {
          // The static classes stay in the template, and a condition adds each of the others.
          if (classes.text) {
            reader.append(` class="${classes.text}"`);
          }
          for (const call of classes.calls) {
            add({ kind: 'call', call });
          }
        } else {
          add({ kind: 'call', call: `$$b.setAttrText($$m, ${pieces.join(' + ')})` });
        }
        index = at - 1;
        continue;
      }
    }
    // Other code in a start tag gives the text of its attributes, such as a class that a
    // condition adds, or the attributes of a form of an action.
    if (reader.inTag && !reader.inQuote && !reader.html.endsWith('=')) {
      // An attribute that a condition adds, `cond ? " name=\"value\"" : ""`, is set as it is.
      const added = CONDITIONAL.exec(code);
      add({
        kind: 'call',
        call: added
          ? `(${added[1]}) && $$m.setAttribute(${JSON.stringify(added[2])}, ${JSON.stringify(added[3]!.replace(/\\"/g, '"'))})`
          : `$$b.setAttrText($$m, ${code})`,
      });
      continue;
    }
    // An insert with no markers, whose value renders once where it is.
    if (insert && !reader.inTag && !reader.raw) {
      const mark = writes.length;
      writes.push([
        {
          kind: 'put',
          value: insert[1]!,
          at: insert[2],
          settled: part.settled,
          promise: part.promise,
        },
      ]);
      reader.append(`<!--x${mark}-->`);
      continue;
    }
    return undefined;
  }
  // Other comments, such as markers that a write does not name, and `<template>` elements, such
  // as of a `$client` callback, are indexed and started when the clone is inserted, which the
  // template asks for. The core starts the `<template>` elements of a clone, not of its template.
  const comments = reader.html.replace(/<!--x\d+-->|<!--\/[biP]-->/g, '');
  const indexed = comments.includes('<!--') || /<template\b/i.test(reader.html) || undefined;
  // An element with handlers and no anchor finds its scope with `closest`, from the anchor of an
  // element around it. The clone writes `b-b` only where it is asked to.
  function getAnchor(element: number): Write | undefined {
    for (const write of writes[marks.get(element) ?? -1] ?? []) {
      if (write.kind === 'anchor') {
        return write;
      }
    }
    return undefined;
  }
  for (const element of reader.handled) {
    if (getAnchor(element)) {
      continue;
    }
    for (let around = reader.parents.get(element); around !== undefined;) {
      const anchor = getAnchor(around);
      if (anchor?.kind === 'anchor') {
        // An element at the top of the clone gets its `b-b` anyway.
        anchor.named = reader.parents.get(around) !== undefined || undefined;
        break;
      }
      around = reader.parents.get(around);
    }
  }
  return {
    html: reader.html,
    writes,
    foreign: reader.foreign,
    indexed,
    ambiguous: reader.ambiguous || undefined,
  };
}

/**
 * A write of cloned markup, as a statement. With `scope`, its value can be a promise, which
 * `fillValue` waits for, with `key` naming its place among the places of the scope.
 */
function promised(
  scope: string | undefined,
  key: string,
  value: string,
  write: (value: string) => string,
): string {
  return scope
    ? `$$b.fillValue(${scope}, ${key}, ${value}, ($$v) => ${write('$$v')});`
    : `${write(value)};`;
}

/**
 * Replaces the `$$html +=` lines of a render with a clone of a template, and the writes on the
 * elements that it marks. `hoist` makes a constant of the module. Returns false when the markup
 * needs HTML, such as markup in a branch or a loop of the render.
 *
 * The lines between the first and the last `$$html +=` can only declare the values of the
 * writes, which run after them. Plain `{` blocks around them go, so the writes see them.
 */
export function cloneLines(
  emitter: Emitter,
  hoist: (code: string) => string,
  fn = 0,
  owner?: object,
): boolean {
  const { lines: source, levels } = emitter;
  // Lines of the function, and lines in its branches and loops. Others are in functions inside.
  function isTop(at: number): boolean {
    return levels[at]!.fn === fn && !levels[at]!.control;
  }
  function isControl(at: number): boolean {
    return levels[at]!.fn === fn && levels[at]!.control;
  }
  // Find the flushes at the top of the function, and stop at one inside a branch or loop.
  const tops: typeof emitter.flushes = [];
  let controlled = false;
  for (const flush of emitter.flushes) {
    if (isTop(flush.line)) {
      tops.push(flush);
    }
    if (isControl(flush.line)) {
      controlled = true;
    }
  }
  if (tops.length === 0 || controlled) {
    return false;
  }
  const first = tops[0]!.line;
  const last = tops.at(-1)!.line;
  const flushLines = new Set<number>();
  for (const flush of tops) {
    flushLines.add(flush.line);
  }
  const dropped = new Set<number>();
  const declared = new Set<string>();
  // The portals between the writes, which run where they are in the source, so the renders that
  // come before them in the source go first. `before`: how many code parts come before.
  const portals: { start: number; end: number; before: number }[] = [];
  for (let at = 0; at < source.length; at++) {
    if (portals.some((portal) => at >= portal.start && at <= portal.end)) {
      continue;
    }
    if (
      at > first &&
      at < last &&
      isTop(at) &&
      /^const \$\$portal\d+ = \(\(\) => \{$/.test(source[at]!.trim())
    ) {
      let end = at + 1;
      while (end < source.length && !(isTop(end) && source[end]!.trim() === '})();')) {
        end++;
      }
      // The call that adds it.
      end++;
      if (end < source.length && /^\$\$b\.add(?:Portal|Head)\(/.test(source[end]!.trim())) {
        let before = 0;
        for (const flush of tops) {
          if (flush.line < at) {
            for (const part of flush.parts) {
              before += 'code' in part ? 1 : 0;
            }
          }
        }
        portals.push({ start: at, end, before });
        for (let line = at; line <= end; line++) {
          dropped.add(line);
        }
        continue;
      }
    }
    if (flushLines.has(at) || !isTop(at)) {
      if (at > first && at < last && isControl(at)) {
        return false;
      }
      continue;
    }
    const line = source[at]!.trim();
    // Plain blocks go, so the clone and the writes see what the blocks declare.
    if (emitter.plainBraces.has(at)) {
      dropped.add(at);
      continue;
    }
    const declaration = /^(?:const|let) ([\w$]+) =/.exec(line);
    if (declaration) {
      // Two blocks can declare the same name, which one function cannot.
      if (declared.has(declaration[1]!)) {
        return false;
      }
      declared.add(declaration[1]!);
    }
    if (at > first && at < last && !line.startsWith('const $$') && !line.startsWith('let $$')) {
      // A reference to an element finds it when it is read. A dynamic tag writes it unless the tag
      // names a component, which forwards the element itself.
      const reference = /^(?:if \(typeof .+ !== 'function'\) )?[\w$]+ = \$\$b\.elementAt\(/.test(
        line,
      );
      // An id that the markup between the writes reads, which the clone writes too.
      const id = /^const [\w$]+ = \$\$b\.makeId\(/.test(line);
      // The close of a function that runs where it is, such as the content of a portal. The close
      // of children also names their export.
      const close = ['};', '})();'].includes(line) || /^\}(?:, [\w$]+)?\);$/.test(line);
      if (!close && !line.startsWith('$$b.') && !reference && !id) {
        return false;
      }
    }
  }
  // One list of parts, with the static parts next to each other as one.
  const parts: Part[] = [];
  for (const flush of tops) {
    for (const part of flush.parts) {
      const previous = parts.at(-1);
      if (previous && 'static' in previous && 'static' in part) {
        parts[parts.length - 1] = { static: previous.static + part.static };
      } else {
        parts.push({ ...part });
      }
    }
  }
  const found = clonedTemplate(
    parts,
    (scope, anchor) => emitter.fills?.has(`${scope}:${anchor}`) ?? false,
    emitter.foreignAround(owner),
  );
  if (!found) {
    return false;
  }
  // With no owner, the place of the markup is not known: HTML that the insert parses takes the
  // namespace of its place, a clone has the one that its template was parsed in.
  if (found.ambiguous && owner === undefined) {
    return false;
  }
  const flush = tops[0];
  const indent = /^ */.exec(emitter.lines[flush!.line]!)![0];
  // The arguments after the count: the foreign element, then 1 for markup that its insert indexes.
  let options = found.foreign ? `, ${JSON.stringify(found.foreign)}` : '';
  if (found.indexed) {
    options += `${found.foreign ? '' : ', undefined'}, 1`;
  }
  const name = hoist(
    `$$b.template(${JSON.stringify(found.html)}, ${found.writes.length}${options})`,
  );
  // The clone gives its marked nodes, then its fragment.
  const lines = [`${indent}const $$e = $$b.clone(${name}), $$f = $$e[${found.writes.length}];`];
  // The calls that fill the nested blocks, after the slots of the body are set, which the
  // renders of the blocks read.
  const fills: string[] = [];
  // The order of the lines that render other markup, by the line, for the portals around them.
  const orders = new Map<string, number>();
  // The writes that read memos which never change, by the scope that reports their rejection
  // and the memos they read. They wait for those memos to settle, so one that loads longer
  // holds back only the writes that read it.
  const settled = new Map<
    string,
    { scope: string; names: string[]; writes: string[]; pend?: true; order?: number }
  >();
  function addLine(line: string, memos: Settled | undefined, order?: number): void {
    if (!memos) {
      lines.push(`${indent}${line}`);
      if (order !== undefined) {
        orders.set(`${indent}${line}`, order);
      }
      return;
    }
    // A write of code that can wait on its own waits apart, so a stop does not repeat the others.
    const key = `${memos.scope} ${memos.names.join(' ')}${memos.pend ? ` ${settled.size}` : ''}`;
    let group = settled.get(key);
    if (!group) {
      group = { scope: memos.scope, names: memos.names, writes: [], pend: memos.pend };
      settled.set(key, group);
    }
    group.writes.push(line);
    if (order !== undefined) {
      group.order = Math.min(group.order ?? order, order);
    }
  }
  let missing = false;
  for (const [index, writes] of found.writes.entries()) {
    // The scope of the anchor of the element, where its content finds its contexts.
    let anchored: Write | undefined;
    for (const write of writes) {
      if (write.kind === 'anchor') {
        anchored = write;
        break;
      }
    }
    const at = anchored?.kind === 'anchor' ? `, ${anchored.scope}` : '';
    // The calls of an element, such as its spreads and their `b-on`, come first, so `keep` sees
    // a `b-on` and writes the `b-b` that its handlers read.
    const ordered: Write[] = [];
    for (const write of writes) {
      if (write.kind === 'call') {
        ordered.push(write);
      }
    }
    for (const write of writes) {
      if (write.kind !== 'call') {
        ordered.push(write);
      }
    }
    for (const write of ordered) {
      if (write.kind === 'anchor') {
        lines.push(
          `${indent}$$b.keep(${write.scope}, ${write.anchor}, $$e[${index}]${write.named ? ', true' : ''});`,
        );
      } else if (write.kind === 'last' && write.promise) {
        lines.push(
          `${indent}$$b.keepValue(${write.scope}, ${write.anchor}, $$e[${index}], ${write.value}, ${write.at ?? 'undefined'}, true);`,
        );
      } else if (write.kind === 'last') {
        lines.push(
          `${indent}$$b.appendText(${write.scope}, ${write.anchor}, $$e[${index}], ${write.value}${write.at ? `, ${write.at}` : ''});`,
        );
      } else if (write.kind === 'text') {
        // A value that can be a promise is written once it settles.
        const helper = write.promise ? 'keepValue' : 'keepText';
        lines.push(
          `${indent}$$b.${helper}(${write.scope}, ${write.anchor}, $$e[${index}], ${write.value}${write.at ? `, ${write.at}` : ''});`,
        );
      } else if (write.kind === 'attribute') {
        const key =
          anchored?.kind === 'anchor'
            ? `${anchored.anchor} ${JSON.parse(write.name) as string}`
            : `x${index} ${JSON.parse(write.name) as string}`;
        // The update of the attribute writes the same place of the scope of the anchor.
        addLine(
          promised(
            write.promise && (anchored?.kind === 'anchor' ? anchored.scope : write.promise),
            JSON.stringify(key),
            write.value,
            (value) => `$$b.setAttr($$e[${index}], ${write.name}, ${value})`,
          ),
          write.settled,
        );
      } else if (write.kind === 'component') {
        addLine(`$$b.place($$e[${index}], ${write.call});`, write.settled, write.order);
      } else if (write.kind === 'comment') {
        lines.push(`${indent}$$b.nameComment($$e[${index}], ${write.data});`);
      } else if (write.kind === 'put') {
        addLine(
          promised(
            write.promise,
            JSON.stringify(`x${index}`),
            write.value,
            (value) => `$$b.putText($$e[${index}], ${value}${write.at ? `, ${write.at}` : ''})`,
          ),
          write.settled,
        );
      } else if (write.kind === 'call') {
        // The places of a spread's promises are those that the update of the spread writes.
        const place =
          anchored?.kind === 'anchor'
            ? `${anchored.scope}, ${anchored.anchor}`
            : `${write.promise}, ${JSON.stringify(`x${index}`)}`;
        lines.push(
          `${indent}${write.call.replace('$$q', () => place).replace('$$m', () => `$$e[${index}]`)};`,
        );
      } else if (write.kind === 'marker') {
        lines.push(
          `${indent}$$b.markBlock($$e[${index}], ${write.scope}, ${write.anchor}, ${JSON.stringify(write.suffix)});`,
        );
      } else if (write.kind === 'block') {
        const call = emitter.fills.get(`${write.scope}:${write.anchor}`);
        if (call === undefined) {
          missing = true;
        } else {
          const fill = `${indent}${call.replace('$$m', () => `$$e[${index}]`)};`;
          fills.push(fill);
          if (write.order !== undefined) {
            orders.set(fill, write.order);
          }
        }
      } else {
        addLine(
          promised(
            write.promise && (anchored?.kind === 'anchor' ? anchored.scope : write.promise),
            anchored?.kind === 'anchor' ? String(anchored.anchor) : JSON.stringify(`x${index}`),
            write.value,
            (value) =>
              write.kind === 'content' && write.text
                ? `$$b.setText($$e[${index}], ${value})`
                : `$$b.setContent($$e[${index}], ${value}${write.at ? `, ${write.at}` : at})`,
          ),
          write.settled,
        );
      }
    }
  }
  // The values of the memos shadow the memos, so the writes read the values.
  for (const group of settled.values()) {
    const names = group.names.join(', ');
    const writes = group.writes.join(' ');
    const body = group.pend ? `$$b.fillPend(${group.scope}, () => { ${writes} });` : writes;
    const line =
      group.pend && names === ''
        ? `${indent}${body}`
        : `${indent}$$b.fillSettled(${group.scope}, [${names}], (${names}) => { ${body} });`;
    lines.push(line);
    if (group.order !== undefined) {
      orders.set(line, group.order);
    }
  }
  if (missing) {
    return false;
  }
  for (const portal of portals) {
    // A fill runs after the places, so no place for a portal after a fill and before a place
    // keeps the order.
    let filled = false;
    for (const fill of fills) {
      filled ||= (orders.get(fill) ?? -1) >= 0 && orders.get(fill)! < portal.before;
    }
    let placed = false;
    for (const line of lines) {
      placed ||= (orders.get(line) ?? -1) >= portal.before;
    }
    if (filled && placed) {
      return false;
    }
  }
  // The scopes that the render makes keep their nodes in arrays of the right size from the start.
  const sizes = new Map<string, number>();
  for (const write of found.writes.flat()) {
    if ('anchor' in write && write.kind !== 'block' && /^\$\$s\d+$/.test(write.scope)) {
      sizes.set(write.scope, Math.max(sizes.get(write.scope) ?? 0, write.anchor + 1));
    }
  }
  for (const [scope, size] of sizes) {
    let at = -1;
    for (const [position, line] of source.entries()) {
      if (line.trim().startsWith(`const ${scope} = $$b.createScope(`)) {
        at = position;
        break;
      }
    }
    const made =
      at === -1 ? undefined : /^(.*\$\$b\.createScope\()(\d+), ([^,)]+)\);$/.exec(source[at]!);
    if (made) {
      source[at] = `${made[1]}${made[2]}, ${made[3]}, undefined, ${size});`;
    }
  }
  // The clone and its writes go where the last `$$html +=` was, after the values they read.
  const level: Level = { fn, control: false };
  // Each portal runs after the renders before it in the source, and before those after it.
  // `src` is the line of the source that a line came from.
  interface Out {
    text: string;
    level: Level;
    order: number;
    src?: number;
  }
  const firstFrom = (list: Out[], before: number): number => {
    const found = list.findIndex((item) => item.order >= before);
    return found === -1 ? list.length : found;
  };
  const cloneOut: Out[] = lines.map((text) => ({ text, level, order: orders.get(text) ?? -1 }));
  const fillOut: Out[] = fills.map((text) => ({ text, level, order: orders.get(text) ?? -1 }));
  for (const portal of portals) {
    const group: Out[] = [];
    for (let at = portal.start; at <= portal.end; at++) {
      group.push({ text: source[at]!, level: levels[at]!, order: -1, src: at });
    }
    const filledBefore = fillOut.some((item) => item.order >= 0 && item.order < portal.before);
    const target = filledBefore ? fillOut : cloneOut;
    target.splice(firstFrom(target, portal.before), 0, ...group);
  }
  const result: string[] = [];
  const resultLevels: Level[] = [];
  const moved = new Map<number, number>();
  function add(items: Out[]): void {
    for (const item of items) {
      if (item.src !== undefined) {
        moved.set(item.src, result.length);
      }
      result.push(item.text);
      resultLevels.push(item.level);
    }
  }
  for (const [at, line] of source.entries()) {
    if (at === last) {
      add(cloneOut);
    } else if (!flushLines.has(at) && !dropped.has(at)) {
      moved.set(at, result.length);
      result.push(line);
      resultLevels.push(levels[at]!);
    }
  }
  add(fillOut);
  source.splice(0, source.length, ...result);
  levels.splice(0, levels.length, ...resultLevels);
  // The lines of the other `$$html +=` and plain blocks, such as of a function inside, moved.
  const others: typeof emitter.flushes = [];
  for (const other of emitter.flushes) {
    if (!flushLines.has(other.line)) {
      others.push({ ...other, line: moved.get(other.line)! });
    }
  }
  emitter.flushes.splice(0, emitter.flushes.length, ...others);
  const braces: number[] = [];
  for (const at of emitter.plainBraces) {
    if (!dropped.has(at)) {
      braces.push(at);
    }
  }
  emitter.plainBraces.clear();
  for (const at of braces) {
    emitter.plainBraces.add(moved.get(at)!);
  }
  return true;
}
