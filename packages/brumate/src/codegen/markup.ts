import type {
  Attribute,
  Block,
  Body,
  ComponentNode,
  DynamicTagNode,
  ElementNode,
  EventAttribute,
  Expression,
  ForBlock,
  Markup,
  RepeatBlock,
  SFCFile,
  TemplateDecl,
  ValueAttribute,
} from '../ast.ts';
import { fileBody, forEachNode } from '../ast.ts';
import { tryCatchesClient } from '../graph.ts';
import { isWithin, lookup } from '../model.ts';
import type { Declaration, Scope, Site } from '../model.ts';
import { isFallbackLiteral } from '../oxc.ts';
import type { oxc } from '../oxc.ts';
import { holdsStream, serverFunctionId } from '../plan.ts';
import { findLoadStarts, hasAwait } from './starts.ts';
import { cloneLines, foreignContext } from './template.ts';
import type { Plan } from '../plan.ts';
import { cleanText, promiseName } from './patch.ts';
import { isPrimitive, neverPromise } from './primitive.ts';
import type { Patch } from './patch.ts';
import {
  awaitedMemos,
  blockingMemos,
  callsPending,
  mayBePromise,
  mayWait,
  plainValues,
  instanceScope,
  isMemo,
  readsPlain,
  scopePath,
  listSentKeys,
  slotIndex,
  templateArgs,
} from './scopes.ts';
import { needsScope } from '../css.ts';
import type { BodyStyles } from '../css.ts';
import { copy, unmarked } from '../sourcemap.ts';
import { insertValue } from '../runtime/html.ts';
import { paragraphComponents } from '../nesting.ts';

/**
 * Elements whose content the parser reads as text, moves, keeps out of the document, or that a
 * tag of raw HTML inside them can close. Raw HTML anywhere under one stays in the state.
 */
const NOT_PRINTABLE = new Set([
  'template',
  'textarea',
  'title',
  'script',
  'style',
  'noscript',
  'xmp',
  'iframe',
  'noembed',
  'noframes',
  'plaintext',
  'select',
  'option',
  'optgroup',
  'datalist',
  'table',
  'caption',
  'colgroup',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'pre',
  'listing',
  'svg',
  'math',
  // A nested `<a>` or `<form>` in the HTML would be moved or dropped.
  'a',
  'form',
  // A start tag in the HTML closes these from inside a `<div>`: `<li>`, `<dd>` and `<dt>` close
  // an open one through `<div>`, `<button>` and `<nobr>` close one in scope, and a block closes
  // a `<p>`.
  'li',
  'dd',
  'dt',
  'button',
  'nobr',
  'p',
]);
/** Elements that hold any flow content, so the parser closes nothing that raw HTML in them opens. */
const PRINTABLE_PARENTS = new Set([
  'div',
  'article',
  'section',
  'main',
  'aside',
  'nav',
  'header',
  'footer',
  'figure',
  'figcaption',
  'blockquote',
  'details',
  'dialog',
  'body',
  'fieldset',
  'search',
]);

const VOID_ELEMENTS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
]);

export const TYPE_DECLARATIONS: Set<string> = new Set([
  'TSInterfaceDeclaration',
  'TSTypeAliasDeclaration',
  'TSDeclareFunction',
  'TSModuleDeclaration',
]);

/**
 * A memo that a value in the browser render reads, which never changes and can be a promise, and
 * the scope that reports its rejection.
 */
export interface Settled {
  names: string[];
  scope: string;
  /** True when the write calls code that can read a memo that is still loading. */
  pend?: true;
}

/**
 * A part of the markup of a render: static HTML, or code that gives HTML. In the browser,
 * `settled` holds the memos that it waits for, and `promise` the scope of a value that can be a
 * promise, which the clone writes once it settles.
 */
export type Part = { static: string } | { code: string; settled?: Settled; promise?: string };

/**
 * True for a memo whose value is never a promise in the browser, such as `count * 2`, an array or
 * a function. A memo with `await` inside is an async function, so its value is a promise whatever
 * its expression gives, as in ``$memo(`Hi ${(await load()).name}`)`` or `$memo([await load()])`.
 */
/** The sites of markup, whose `await` of a memo the browser waits for at the start of the markup. */
const MARKUP_SITES = new Set(['insert', 'attribute', 'tag', 'spread', 'style', 'block', 'prop']);

function isNeverPromise(declaration: Declaration): boolean {
  const node = declaration.site?.node;
  return declaration.kind === 'memo' && node !== undefined && neverPromise(node);
}

/**
 * True for a memo that can hold a promise in the browser: an `await` in it makes one, and others
 * give one unless they always give a primitive, an array or a function.
 */
function mayLoad(declaration: Declaration): boolean {
  return (
    (declaration.kind === 'memo' || declaration.kind === 'async-memo') &&
    !isNeverPromise(declaration)
  );
}

/**
 * True if markup can render a `#loading` block: one of its own, or one in a component, or in
 * children or a template that an insert renders.
 */
function mayReveal(nodes: Markup[]): boolean {
  let found = false;
  forEachNode(nodes, (node) => {
    found ||=
      node.kind === 'loading' ||
      node.kind === 'component' ||
      node.kind === 'dynamic' ||
      node.kind === 'insert';
  });
  return found;
}

/** The static or value attribute named `style`. */
function findStyleAttribute(attributes: Attribute[]): Attribute | undefined {
  for (const attribute of attributes) {
    if ((attribute.kind === 'static' || attribute.kind === 'value') && attribute.name === 'style') {
      return attribute;
    }
  }
  return undefined;
}

/** Whether a value holds other values, so functions can sit inside it. */
function nested(node: oxc.Node): boolean {
  return node.type === 'ObjectExpression' || node.type === 'ArrayExpression';
}

/** Whether any attribute is a spread. */
function hasSpread(attributes: readonly { kind: string }[]): boolean {
  for (const attribute of attributes) {
    if (attribute.kind === 'spread') {
      return true;
    }
  }
  return false;
}

/** Whether a site reads a prop or the rest of the props. */
function readsProps(site: Site | undefined): boolean {
  for (const read of site?.reads ?? []) {
    if (read.declaration.kind === 'prop' || read.declaration.kind === 'props-rest') {
      return true;
    }
  }
  return false;
}

/** True if a site calls a template, or a function, which can return the output of one. */
function callsTemplate(site: Site | undefined): boolean {
  for (const declaration of site?.calls ?? []) {
    if (declaration.kind === 'template' || declaration.kind === 'function') {
      return true;
    }
  }
  return false;
}

/** The read of `field ? $store(field.key) : undefined`, or the node itself. */
function guardedRead(node: oxc.Node | null | undefined): oxc.Node | null | undefined {
  return node?.type === 'ConditionalExpression' && node.test.type === 'Identifier'
    ? node.consequent
    : node;
}

/** The name of the compile-time function that a declarator calls, for `$getContext` and `$id`. */
function specialCall(
  declarator: oxc.VariableDeclarator,
): '$getContext' | '$store' | '$id' | '$isPassed' | '$route' | '$navigation' | undefined {
  const init = guardedRead(declarator.init);
  if (init?.type !== 'CallExpression' || init.callee.type !== 'Identifier') {
    return undefined;
  }
  const name = init.callee.name;
  return name === '$getContext' ||
    name === '$store' ||
    name === '$id' ||
    name === '$isPassed' ||
    name === '$route' ||
    name === '$navigation'
    ? name
    : undefined;
}

/** The attribute that sets the method of a form, by the attribute that sets its action. */
const FORM_METHODS = new Map([
  ['action', 'method'],
  ['formaction', 'formmethod'],
]);

/** The contexts that the runtime provides, by the compile-time function that reads them. */
const BUILT_IN_CONTEXTS: Record<string, string> = {
  $route: '$$b.routeContext',
  $navigation: '$$b.navigationContext',
};

export interface EmitterOptions {
  mode: 'server' | 'client';
  /**
   * Keeps local functions in client code. Render functions of a client
   * module skip them, because the module has its own copies that read slots.
   */
  functions?: boolean;
  /**
   * For a client render function: the scopes it renders (a body and the
   * templates it calls), the scope that contains the body, and the
   * expression for that scope's instance.
   */
  outer?: { inside: Scope[]; base: Scope; baseVar: string };
  /**
   * For a render that clones a template: the render functions of the nested `#if` and `#for`
   * blocks that it fills after the clone, in place of their markup. A block that it gives none
   * for renders inline.
   */
  fills?: (block: Block) => Fill | undefined;
  /**
   * Makes a constant of the module, for the templates that the functions of children clone. The
   * functions of children render HTML without it.
   */
  hoist?: (code: string) => string;
  /**
   * For a client render function: the reads of memos that a `#try` body makes alone, by the scope
   * of the body. They run in the body, so a memo that holds an error throws inside the `#try`.
   */
  deferred?: Map<Scope, string[]>;
  /**
   * For the render module: an `await $memo` of the instance script splits the render there, and
   * the rest of it runs in `$$b.wait` when the memo settles.
   */
  waits?: boolean;
}

/**
 * Where a line of a render is: in which function, by its number, or -1 outside any, and whether
 * in an `if`, a loop or another branch of it. See `Emitter.levels`.
 */
export interface Level {
  fn: number;
  control: boolean;
}

/** The render functions that fill a nested block of a clone. */
export type Fill = { kind: 'if'; renders: string[] } | { kind: 'for'; render: string };

/** Writes code that renders markup to an HTML string, on the server or on the client. */
/** The exports of the core that do on the client what the server's render context does. */
/** The `$handler` calls that each patch has edited, since emitters of a file share its patch. */
const handlerEdits = new WeakMap<Patch, Set<object>>();

/** The tags that HTML and SVG both have, so the parent decides the namespace of the element. */
const AMBIGUOUS_TAGS = new Set(['a', 'script', 'style', 'title']);

/** True if markup has an element at its top that HTML and SVG both have. */
function hasAmbiguousTop(nodes: Markup[]): boolean {
  for (const node of nodes) {
    if (node.kind === 'element' && AMBIGUOUS_TAGS.has(node.tag.toLowerCase())) {
      return true;
    }
    if (node.kind === 'fragment' && hasAmbiguousTop(node.children)) {
      return true;
    }
  }
  return false;
}

const CLIENT_HELPERS: Record<string, string> = {
  scope: 'createScope',
  slots: 'setSlots',
  item: 'setItem',
  element: 'elementAt',
  id: 'makeId',
  own: 'setOwner',
  provide: 'provideValue',
  consume: 'consumeContext',
  consumeStore: 'consumeStore',
  toStore: 'toStore',
  head: 'addHead',
  portal: 'addPortal',
  style: 'addStyle',
  fn: 'handlerProp',
  bindings: 'bindings',
  after: 'afterInsert',
  restRef: 'restRef',
  spreadNames: 'spreadNames',
  spreadFixed: 'spreadFixed',
  title: 'title',
};

/** The named character references that markup reads. Others stay as they are written. */
const NAMED: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  hellip: '\u2026',
  mdash: '\u2014',
  ndash: '\u2013',
  lsquo: '\u2018',
  rsquo: '\u2019',
  ldquo: '\u201c',
  rdquo: '\u201d',
  laquo: '\u00ab',
  raquo: '\u00bb',
  middot: '\u00b7',
  bull: '\u2022',
  times: '\u00d7',
  euro: '\u20ac',
};

/**
 * Markup text or a static attribute value, with its character references
 * read. A number that is no character, such as one past 0x10FFFF, reads as
 * U+FFFD, as the browser reads it.
 */
function decodeReferences(html: string): string {
  return html.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (match, name: string) => {
    if (name[0] === '#') {
      const code =
        name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
      return valid ? String.fromCodePoint(code) : '\ufffd';
    }
    return NAMED[name.toLowerCase()] ?? match;
  });
}

/**
 * The name of the export that starts the window of a windowed list, which the HTML gives in
 * `load=`. Anchors are numbered per scope, so two lists can have the same number.
 */
export function nameWindow(plan: Plan, block: Block): string {
  const anchor = plan.anchors.get(block);
  // The first windowed list with this number takes `w<anchor>`. A later one adds its body scope.
  let first: typeof block | undefined;
  for (const [other, index] of plan.anchors) {
    if (index === anchor && 'kind' in other && other.kind === 'for' && other.window) {
      first = other;
      break;
    }
  }
  return first === block
    ? `w${anchor}`
    : `w${anchor}_${plan.bodyScopes.get((block as Block & { kind: 'for' }).body)!.id}`;
}

/** The value of a static attribute, with its character references read. */
export function decodeAttribute(text: string): string {
  return decodeReferences(text);
}

/** The text that markup text shows, with its character references read. */
function decodeText(html: string): string {
  return decodeReferences(html);
}

/** Code that holds a place for nodes in HTML: a component, a dynamic tag or a block. */
const PLACES = /^\$\$b\.(?:component|dynamic|nodes)\(/;

/** The names of the parameters whose type is text: a string, a number or a boolean. */
function textParameters(params: oxc.ParamPattern[]): Set<string> {
  const names = new Set<string>();
  for (const param of params) {
    if (param.type !== 'Identifier') {
      continue;
    }
    const type = param.typeAnnotation?.typeAnnotation.type;
    if (type === 'TSStringKeyword' || type === 'TSNumberKeyword' || type === 'TSBooleanKeyword') {
      names.add(param.name);
    }
  }
  return names;
}

/** True when the compiler knows an expression is text: a literal, a template string or a text parameter. */
function isText(node: oxc.Node, names: Set<string>): boolean {
  if (node.type === 'Literal' || node.type === 'TemplateLiteral') {
    return true;
  }
  return node.type === 'Identifier' && names.has(node.name);
}

/** The markup of an inserted literal, such as `{'<b>'}`, or undefined for other code. */
function literalText(node: oxc.Node): string | undefined {
  if (node.type === 'Literal') {
    return 'regex' in node && node.regex ? undefined : insertValue(node.value);
  }
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return insertValue(node.quasis[0]!.value.cooked);
  }
  return undefined;
}

/**
 * Blocks whose shape on the server depends on data: which branch renders,
 * how many items a list has, whether a body throws or shows. The server
 * numbers the scopes of their bodies after an ID of the block's own.
 */
const DATA_SHAPED = new Set(['if', 'switch', 'for', 'repeat', 'try', 'offscreen']);

export class Emitter {
  readonly lines: string[] = [];
  /** Each `$$html +=` line, by its index in `lines`, with its parts, for cloned templates. */
  readonly flushes: { line: number; parts: Part[] }[] = [];
  /**
   * Where each line of `lines` is, for cloned templates: in which function, the first being 0,
   * and whether in a branch or a loop of it. Plain `{` blocks do not count.
   */
  readonly levels: Level[] = [];
  /** The lines that open or close a plain `{` block, which a clone can drop. */
  readonly plainBraces: Set<number> = new Set();
  /** The kinds of the `{` that are open: of a function, a branch or loop, or a plain block. */
  private braces: { kind: 'fn' | 'control' | 'plain'; fn?: number }[] = [];
  private fnCount = 0;
  /** The number of `$$b.wait` calls that the render opened, which its end closes. */
  waits = 0;
  /** Declarations that the rest of a render after `await` can assign: `let` before the split. */
  private reassignable: Set<Declaration> = new Set();
  /**
   * The scope whose script the function that is being written splits at `await $memo`: the
   * component in the render module, or the body of a render function of a block.
   */
  private splitScope: Scope | undefined;
  /** The awaited memos that a split waits for, so markup after it reads their values. */
  private readonly splitMemos = new Set<Declaration>();
  /** In the browser, the awaited memos whose loads start before their `await`, in `$$w_<name>`. */
  private readonly startedMemos = new Set<Declaration>();
  /** The index that each awaited memo without a slot waits at, past the slots of its scope. */
  private readonly slotlessWaits = new Map<Scope, Map<Declaration, number>>();
  /** The memos that hold a primitive on the server, for the start points of loads in the browser. */
  private serverInline: Set<Declaration> | undefined;
  /** In the browser, the awaited memos of other loads that the load of a statement reads. */
  private readonly loadMemos = new Map<oxc.Node, Declaration[]>();
  /**
   * The calls that fill the nested blocks of a clone, by the scope and the anchor of each block.
   * `$$m` in a call is the start comment of the block.
   */
  readonly fills: Map<string, string> = new Map();
  private readonly file: SFCFile;
  private readonly plan: Plan;
  private readonly patch: Patch;
  private readonly options: EmitterOptions;
  private readonly sitesByNode = new Map<object, Site>();
  private readonly refTargets = new Map<object, Declaration>();
  /** The components inside a `<p>`, which the server checks in development. */
  private readonly inParagraph: Set<object>;
  private readonly wait: string;
  private readonly async: string;
  /** The render context as an argument, which the client's helpers do not take. */
  private readonly ctxArgument: string;
  /** Async memos that the server awaits where they are declared. */
  private readonly blocking: Set<Declaration>;
  /** Memos and signals that hold a primitive on the server, so it awaits none of them. */
  private readonly inline: Set<Declaration>;
  /** The sites of the markup that update in the browser. */
  private readonly liveSites = new Set<Site>();
  private parts: Part[] = [];
  private depth = 0;
  /** How many of this component's elements contain the current node. */
  private nesting = 0;
  /** The `nesting` where the body that renders began, so its top-level elements are at this level. */
  private bodyBase = 0;
  /** How many `#head` blocks contain the current node, where a `<title>` sets the title of the page. */
  private headBlocks = 0;
  private counter = 0;
  /** The tags of the elements around the node that renders, innermost last. */
  private readonly elements: string[] = [];
  /**
   * On the server, the place of markup at the top level of what renders now, as code: `$$place`
   * at the root of the component and in children, which get it from where they are inserted,
   * and `0` in a template or a `#head` or portal body, whose markup goes elsewhere. See `place`.
   */
  private topPlace = '$$place';

  constructor(file: SFCFile, plan: Plan, patch: Patch, options: EmitterOptions) {
    this.file = file;
    this.plan = plan;
    this.patch = patch;
    this.options = options;
    this.wait = options.mode === 'server' ? 'await ' : '';
    this.async = options.mode === 'server' ? 'async ' : '';
    this.ctxArgument = options.mode === 'server' ? '$$ctx' : 'undefined';
    // The mark of an insert that may hold nodes (see `emitTemplate`) has a number that the source
    // does not hold, so no text of the component reads as one.
    let number = 0;
    while (file.source.includes(`$$n${number}:`)) {
      number++;
    }
    this.mark = `/*$$n${number}:`;
    // Only the dev server checks, so a build carries no hint.
    this.inParagraph =
      options.mode === 'server' && !plan.hideNames ? paragraphComponents(file) : new Set();
    this.blocking = blockingMemos(plan);
    this.splitScope = options.waits ? plan.graph.model.component : undefined;
    this.inline = options.mode === 'server' ? plainValues(plan, this.blocking) : new Set();
    for (const site of plan.graph.model.sites) {
      this.sitesByNode.set(site.node, site);
    }
    for (const node of plan.graph.nodes) {
      if (node.kind !== 'source' && plan.graph.live.has(node)) {
        this.liveSites.add(node.site);
      }
    }
    this.addHandlerEdits();
    this.addBindEdits();
    for (const declaration of plan.graph.model.declarations) {
      for (const ref of declaration.refs) {
        this.refTargets.set(ref.attribute, declaration);
      }
    }
  }

  /**
   * `$handler(fn, ...args)` marks its function as a client function with its
   * arguments, `fn(fn, "<id>#<export>", scope, [args])`, so a spread can
   * pass it on. The calls are edits of the source, wherever they are in a
   * script. Emitters of one file share its patch, so each call is edited once.
   */
  private addHandlerEdits(): void {
    let edited = handlerEdits.get(this.patch);
    if (!edited) {
      handlerEdits.set(this.patch, (edited = new Set()));
    }
    for (const site of this.plan.graph.model.sites) {
      const call = site.handler;
      const fn = call?.arguments[0];
      if (!call || !fn || edited.has(call)) {
        continue;
      }
      edited.add(call);
      const args = call.arguments.slice(1);
      const symbol = this.plan.symbols.get(site);
      if (!symbol) {
        // A handler that nothing in the browser can reach is the function alone.
        this.patch.replace(call.start, fn.start, '(');
        this.patch.replace(fn.end, call.end, ')');
        continue;
      }
      const ref = JSON.stringify(`${this.plan.id}#${symbol}`);
      const scope = this.scopeVar(instanceScope(this.plan, site.scope));
      this.patch.replace(call.start, fn.start, `${this.helper('fn')}(`);
      if (args.length === 0) {
        this.patch.replace(fn.end, call.end, `, ${ref}, ${scope})`);
      } else {
        this.patch.replace(fn.end, args[0]!.start, `, ${ref}, ${scope}, [`);
        this.patch.replace(args.at(-1)!.end, call.end, '])');
      }
    }
  }

  /**
   * `$bind(name)` passes the child the value of the name with its slot,
   * `binding(name, scope, slot)`, so the child's writes reach it.
   */
  private addBindEdits(): void {
    let edited = handlerEdits.get(this.patch);
    if (!edited) {
      handlerEdits.set(this.patch, (edited = new Set()));
    }
    for (const { call, declaration, setter } of this.plan.graph.model.bindings) {
      const [target, fn] = call.arguments;
      if (!target || edited.has(call)) {
        continue;
      }
      edited.add(call);
      const scope = this.scopeVar(instanceScope(this.plan, declaration.scope));
      const slot = slotIndex(this.plan, declaration);
      this.patch.replace(call.start, target.start, '$$b.binding((');
      const symbol = setter && this.plan.symbols.get(setter);
      if (!fn || !setter || !symbol) {
        this.patch.replace(target.end, call.end, `), ${scope}, ${slot})`);
        continue;
      }
      // The setter loads with its own part, as a handler of `$handler` does.
      const ref = JSON.stringify(`${this.plan.id}#${symbol}`);
      const owner = this.scopeVar(instanceScope(this.plan, setter.scope));
      this.patch.replace(target.end, fn.start, `), ${scope}, ${slot}, ${this.helper('fn')}(`);
      this.patch.replace(fn.end, call.end, `, ${ref}, ${owner}))`);
    }
  }

  // Output

  line(code: string): void {
    this.flush();
    this.push(`${'  '.repeat(this.depth)}${code}`);
    if (code.endsWith('{')) {
      this.depth++;
      const trimmed = code.trim();
      if (trimmed === '{') {
        this.plainBraces.add(this.lines.length - 1);
      }
      if (trimmed === '{') {
        this.braces.push({ kind: 'plain' });
      } else if (/=> \{$|^(?:export )?(?:default )?function\b/.test(trimmed)) {
        this.braces.push({ kind: 'fn', fn: this.fnCount++ });
      } else {
        this.braces.push({ kind: 'control' });
      }
    }
  }

  /** Opens the rest of a render after `await`, which stays in the function that holds it. */
  private openRest(code: string): void {
    this.flush();
    const fn = this.currentFn;
    this.push(`${'  '.repeat(this.depth)}${code}`);
    this.depth++;
    this.braces.push({ kind: 'fn', fn });
    this.waits++;
  }

  /**
   * Writes the body of a render function whose script `await $memo` splits: `content` writes
   * the body of `scope`, and the rests that it opened close after `end`, the return line.
   */
  splitBody(scope: Scope | undefined, content: () => void, end: () => void): void {
    const outer = this.splitScope;
    const waits = this.waits;
    const memos = [...this.splitMemos];
    this.splitScope = scope;
    content();
    this.splitScope = outer;
    end();
    // The memos that the function waited for are values only inside it.
    this.splitMemos.clear();
    for (const memo of memos) {
      this.splitMemos.add(memo);
    }
    for (; this.waits > waits; this.waits--) {
      this.close('});');
    }
  }

  close(code = '}'): void {
    this.flush();
    this.depth--;
    if (this.braces.pop()?.kind === 'plain' && code === '}') {
      this.plainBraces.add(this.lines.length);
    }
    this.push(`${'  '.repeat(this.depth)}${code}`);
    if (code.endsWith('{')) {
      this.depth++;
      this.braces.push({ kind: 'control' });
    }
  }

  /** `svg` or `math` when the elements around `owner`, a body or children, put its markup there. */
  foreignAround(owner: object | undefined): string | undefined {
    return foreignContext(this.file, owner);
  }

  /**
   * The return of a render function of the browser: its clone, its HTML, or an empty string
   * for a function with no markup, which is not HTML that the core must parse.
   */
  returnLine(fn: number, cloned: boolean): string {
    if (cloned) {
      return 'return $$f;';
    }
    let markup = false;
    for (const flush of this.flushes) {
      if (this.levels[flush.line]!.fn === fn) {
        markup = true;
        break;
      }
    }
    return markup ? 'return $$html;' : "return '';";
  }

  /** The number of the function that the next line is in, or -1. */
  get currentFn(): number {
    for (let i = this.braces.length - 1; i >= 0; i--) {
      const brace = this.braces[i]!;
      if (brace.kind === 'fn') {
        return brace.fn ?? -1;
      }
    }
    return -1;
  }

  /** Adds a line, with where it is. */
  private push(line: string): void {
    this.lines.push(line);
    // The innermost function brace, and whether a control brace sits inside it.
    let at = -1;
    let control = false;
    for (let i = this.braces.length - 1; i >= 0; i--) {
      const kind = this.braces[i]!.kind;
      if (kind === 'fn') {
        at = i;
        break;
      }
      if (kind === 'control') {
        control = true;
      }
    }
    this.levels.push({
      fn: at === -1 ? -1 : this.braces[at]!.fn!,
      control,
    });
  }

  /** Copies source code, keeping the indentation of its lines relative to the first. */
  raw(code: string, offset: number): void {
    this.flush();
    const lineStart = this.file.source.lastIndexOf('\n', offset - 1) + 1;
    const column = offset - lineStart;
    const indent = '  '.repeat(this.depth);
    for (const [index, line] of code.split('\n').entries()) {
      const text = index === 0 ? line : line.replace(new RegExp(`^ {0,${column}}`), '');
      this.push(unmarked(text).trim() === '' ? '' : `${indent}${text}`);
    }
  }

  private html(text: string): void {
    const last = this.parts.at(-1);
    if (last && 'static' in last) {
      last.static += text;
    } else {
      this.parts.push({ static: text });
    }
  }

  private code(code: string, settled?: Settled, promise?: string): void {
    const part: Part = settled ? { code, settled } : { code };
    if (promise) {
      part.promise = promise;
    }
    this.parts.push(part);
  }

  /**
   * In the browser, the code of a value of markup that calls code that can read a memo that is
   * still loading. The value is a promise then, which the clone waits for.
   */
  private pended(code: string, expression: Expression, scope: Scope): string {
    const promise = this.promiseScope(expression, scope);
    return promise && callsPending(this.sitesByNode.get(expression.ast))
      ? `$$b.pend(() => (${code}), ${promise})`
      : code;
  }

  /**
   * In the browser, the scope of a value of markup that can be a promise: one that calls code,
   * such as `{load(id)}`, or reads a prop typed as a promise. The clone writes its value once it
   * settles, and a `#loading` around it shows its fallback until then.
   */
  private promiseScope(expression: Expression, scope: Scope): string | undefined {
    return this.options.mode === 'client' &&
      mayBePromise(expression.ast, this.sitesByNode.get(expression.ast))
      ? this.scopeVar(instanceScope(this.plan, scope))
      : undefined;
  }

  /**
   * In the browser, the memos that values of the markup read that never change and can be a
   * promise, such as an insert, the headers of a block or the props of a component. No update
   * writes them when the memos settle, so the clone holds back what reads them.
   */
  private settledMemos(expressions: Expression[], scope: Scope, waits = true): Settled | undefined {
    if (this.options.mode !== 'client') {
      return undefined;
    }
    const names: string[] = [];
    let pend = false;
    for (const expression of expressions) {
      const site = this.sitesByNode.get(expression.ast);
      // A site that reads a live memo is live too, as the graph spreads liveness to its readers,
      // so the memos below never change.
      if (!site || this.liveSites.has(site)) {
        return undefined;
      }
      pend ||= waits && callsPending(site);
      for (const reference of site.reads) {
        const declaration = reference.declaration;
        // A read inside a function counts too, such as `list.map(() => value)`, as the function
        // gets the value that the memo settles to.
        if (
          isMemo(declaration) &&
          !isNeverPromise(declaration) &&
          // `wait` gives the rest of the render the value of a memo that the script awaits.
          !this.splitMemos.has(declaration) &&
          !names.includes(declaration.name)
        ) {
          names.push(declaration.name);
        }
      }
    }
    if (names.length === 0 && !pend) {
      return undefined;
    }
    const own = this.scopeVar(instanceScope(this.plan, scope));
    return pend ? { names, scope: own, pend } : { names, scope: own };
  }

  flush(): void {
    if (this.parts.length === 0) {
      return;
    }
    const parts = this.parts;
    this.parts = [];
    this.flushes.push({ line: this.lines.length, parts });
    const pieces: string[] = [];
    for (const part of parts) {
      pieces.push('static' in part ? JSON.stringify(part.static) : part.code);
    }
    const value = pieces.join(' + ');
    this.push(`${'  '.repeat(this.depth)}$$html += ${value};`);
  }

  /**
   * The value of a runtime call that returns a string, or a promise when it
   * is not ready. The server awaits only a promise, because most values are
   * ready and each await pauses the render. `$$t` is a variable of the
   * module. Nothing runs between its write and its read.
   */
  private ready(call: string): string {
    return this.options.mode === 'server'
      ? `(typeof ($$t = ${call}) === 'string' ? $$t : await $$t)`
      : call;
  }

  /** The value of a memo, which the server awaits only when it is still loading. */
  private memoValue(name: string): string {
    return `(($$t = $$b.ready(${promiseName(name)})) instanceof Promise ? await $$t : $$t)`;
  }

  private unique(prefix: string): string {
    return `$$${prefix}${this.counter++}`;
  }

  private expression(expression: Expression): string {
    return `(${this.patch.slice(expression.start, expression.end)})`;
  }

  // Scopes

  /** The expression for the instance of a scope that gets an ID. */
  scopeVar(scope: Scope): string {
    const outer = this.options.outer;
    if (outer && !this.isInside(scope)) {
      return scopePath(this.plan, outer.baseVar, outer.base, scope);
    }
    return `$$s${scope.id}`;
  }

  /**
   * `let` for a declaration that a render of children assigns, and `const` for the rest. `at` is
   * the range of the name or of the pattern.
   */
  keyword(at: { start: number; end: number }): 'const' | 'let' {
    if (this.options.mode === 'client') {
      for (const declaration of this.plan.refreshed) {
        if (declaration.range.start >= at.start && declaration.range.end <= at.end) {
          return 'let';
        }
      }
    }
    return 'const';
  }

  /** True if a render outside the render module reads the outer value into a variable. */
  private declaresOuter(declaration: Declaration, node: ComponentNode | DynamicTagNode): boolean {
    const start = node.children[0]!.start;
    const end = node.children.at(-1)!.end;
    for (const read of declaration.reads) {
      const at = read.site.node as { start: number; end: number };
      if (
        read.site.kind !== 'event' &&
        (this.isInside(read.site.scope) || (start <= at.start && at.end <= end))
      ) {
        return true;
      }
    }
    return false;
  }

  /** True if a client render function renders the scope, so its variables are local. */
  private isInside(scope: Scope): boolean {
    const outer = this.options.outer;
    if (!outer) {
      return true;
    }
    for (const item of outer.inside) {
      if (isWithin(scope, item)) {
        return true;
      }
    }
    return false;
  }

  private anchor(scope: Scope, target: object): { scope: string; index: number } | undefined {
    const index = this.plan.anchors.get(target as Markup);
    if (index === undefined) {
      return undefined;
    }
    // A scope that a client render does not create is an instance, such as the scope that
    // children were written in, and an anchor names its ID.
    const name = this.scopeVar(scope);
    return { scope: this.isInside(scope) ? name : `${name}.id`, index };
  }

  /** Creates the instance of a body scope. */
  private createScope(scope: Scope): void {
    const parent = instanceScope(this.plan, scope.parent!);
    this.line(
      `const ${this.scopeVar(scope)} = ${this.helper('scope')}(${scope.id}, ${this.scopeVar(parent)});`,
    );
  }

  /** On the server, records the bound props before the markup, for `refKey`. */
  private emitBound(scope: Scope): void {
    if (this.options.mode !== 'server') {
      return;
    }
    const bindable = this.bindableProps(scope);
    if (bindable.length > 0) {
      this.line(`$$ctx.bound(${this.scopeVar(scope)}, $$props, { ${bindable.join(', ')} });`);
    }
  }

  /** The props that the component writes, as `"key": slot` entries. */
  private bindableProps(scope: Scope): string[] {
    const bindable: string[] = [];
    const slots = this.plan.scopes.get(scope)?.slots ?? [];
    for (const [index, slot] of slots.entries()) {
      if (slot.kind === 'prop' && slot.writable && slot.propKey !== undefined) {
        bindable.push(`${JSON.stringify(slot.propKey)}: ${index}`);
      }
    }
    return bindable;
  }

  /**
   * The call that counts the memos that a body waits for. A memo with a slot is named by its scope
   * and slot, so the wait follows its latest load and needs no local variable. A memo with no slot
   * is named by its value.
   */
  private countLoadsCall(scope: Scope, declarations: Declaration[]): string {
    const values: string[] = [];
    const memos: string[] = [];
    for (const declaration of declarations) {
      const slot = slotIndex(this.plan, declaration);
      if (slot === -1) {
        values.push(declaration.name);
      } else {
        const owner = this.scopeVar(instanceScope(this.plan, declaration.scope));
        memos.push(`[${owner}, ${slot}]`);
      }
    }
    const rest = memos.length > 0 ? `, [${memos.join(', ')}]` : '';
    const at = this.scopeVar(instanceScope(this.plan, scope));
    return `$$b.countLoads(${at}, [${values.join(', ')}]${rest});`;
  }

  emitSlots(scope: Scope): void {
    const slots = this.plan.scopes.get(scope)?.slots ?? [];
    const keys = this.options.mode === 'server' ? listSentKeys(this.plan, scope) : [];
    if (slots.length > 0 || keys.length > 0) {
      // A memo that the render did not wait for is in the state as its value when it is ready,
      // such as one that a `#loading` body rendered in place, and as a promise while it loads.
      const values: string[] = [];
      const slotNames: string[] = [];
      for (const slot of slots) {
        const sent = this.isPromise(slot) || this.held.has(slot);
        values.push(sent ? `$$b.stateValue(${promiseName(slot.name)})` : slot.name);
        slotNames.push(slot.name);
      }
      // The server also passes the names, so an error can say which value cannot be sent.
      const names = this.options.mode === 'server' ? `, ${JSON.stringify(slotNames)}` : '';
      // The key of each `#key` block goes after the slots, so the first write can compare it.
      const reads: string[] = [];
      for (const block of keys) {
        reads.push(`() => ${this.expression(block.value)}`);
      }
      let list = `[${values.join(', ')}]`;
      if (reads.length > 0) {
        list = `$$b.appendKeys(${list}, ${reads.join(', ')})`;
      }
      this.line(`${this.helper('slots')}(${this.scopeVar(scope)}, ${list}${names});`);
    }
    // The browser notes the key of each `#key` block that it rendered, so the first update can
    // compare it.
    if (this.options.mode === 'client') {
      for (const block of listSentKeys(this.plan, scope)) {
        const anchor = this.anchor(scope, block)!;
        this.line(
          `$$b.noteKey(${anchor.scope}, ${anchor.index}, () => ${this.expression(block.value)});`,
        );
      }
    }
    // In the browser, a `#loading` body around the render waits for the memos that the server
    // waits for where they are declared, as markup outside every `#loading` body reads them.
    if (this.options.mode === 'client') {
      const loads: Declaration[] = [];
      for (const declaration of scope.declarations.values()) {
        if (this.blocking.has(declaration) && mayLoad(declaration)) {
          loads.push(declaration);
        }
      }
      if (loads.length > 0) {
        this.line(this.countLoadsCall(scope, loads));
      }
    }
    // The props that the component writes, which a parent can bind with `$bind`.
    if (scope.kind === 'component') {
      const bindable = this.bindableProps(scope);
      if (bindable.length > 0) {
        this.line(
          `${this.helper('bindings')}(${this.scopeVar(scope)}, $$props, { ${bindable.join(', ')} });`,
        );
      }
    }
  }

  /** True if the server inserts a primitive, such as a memo that it computes as a plain value. */
  private isPrimitiveInsert(expression: Expression): boolean {
    if (this.options.mode !== 'server') {
      return false;
    }
    const site = this.sitesByNode.get(expression.ast);
    return isPrimitive(expression.ast, (name) =>
      readsPlain(site, name, (declaration) => this.inline.has(declaration)),
    );
  }

  /** The memos that `awaitHeld` waits for: a failure leaves the variable of the memo empty. */
  private readonly held = new Set<Declaration>();

  /** True for an async memo that is a promise where its scope ends, on the server. */
  private isPromise(declaration: Declaration): boolean {
    return (
      this.options.mode === 'server' &&
      isMemo(declaration) &&
      !this.blocking.has(declaration) &&
      !this.inline.has(declaration)
    );
  }

  /**
   * The memos of a statement that the server waits for where they are
   * declared. `awaited` is true when every one of them is declared with
   * `await $memo(…)`. Such statements in a row form a run: every memo of
   * the run starts, and the render waits for all of them where the run
   * ends, so independent memos load at the same time. A memo that the
   * markup makes the page wait for, without the keyword, is awaited on its
   * own, as the code reads.
   */
  private blockingDeclarations(
    statement: oxc.Node,
    server = this.options.mode === 'server',
  ): { declarations: Declaration[]; awaited: boolean } | undefined {
    if (!server || statement.type !== 'VariableDeclaration') {
      return undefined;
    }
    // The browser places loads as the server does, which knows the memos that hold a primitive.
    const inline =
      this.options.mode === 'server'
        ? this.inline
        : (this.serverInline ??= plainValues(this.plan, this.blocking));
    const declarations: Declaration[] = [];
    let awaited = true;
    for (const declarator of statement.declarations) {
      let init = declarator.init;
      if (init?.type === 'AwaitExpression') {
        init = init.argument;
      }
      const argument = init?.type === 'CallExpression' ? init.arguments[0] : undefined;
      const declaration = argument && this.sitesByNode.get(argument)?.declaration;
      if (!declaration || !isMemo(declaration) || !this.blocking.has(declaration)) {
        awaited = false;
        continue;
      }
      awaited &&= declaration.awaited === true;
      if (!inline.has(declaration)) {
        declarations.push(declaration);
      }
    }
    return declarations.length === 0 ? undefined : { declarations, awaited };
  }

  /**
   * Waits for a memo that the markup reads, and keeps its error for the read: the markup reads
   * the memo in place, so the `#try` around the read gets the error. A `#loading` or `#defer`
   * body waits for the memos that only it reads the same way.
   */
  private awaitHeld(declaration: Declaration): void {
    // The variable stays empty when the memo fails, so the state takes the memo itself.
    this.held.add(declaration);
    this.line(`let ${declaration.name};`);
    this.line(`try { ${declaration.name} = ${this.memoValue(declaration.name)}; } catch {}`);
  }

  /** Waits for the memos of a run of declarations, and gives each its value. */
  private awaitRun(run: Declaration[]): void {
    if (run.length === 1) {
      const [declaration] = run as [Declaration];
      this.line(
        `${this.keyword(declaration.range)} ${declaration.name} = ${this.memoValue(declaration.name)};`,
      );
      return;
    }
    const names: string[] = [];
    for (const declaration of run) {
      names.push(promiseName(declaration.name));
    }
    this.line(`if (($$t = $$b.waitAll([${names.join(', ')}])) !== undefined) await $$t;`);
    for (const declaration of run) {
      this.line(`const ${declaration.name} = $$b.read(${promiseName(declaration.name)});`);
    }
  }

  /**
   * True for a statement that runs nothing where it is written on the server,
   * such as `$effect`, an import or a type. It does not end a run of awaits.
   */
  private isQuiet(statement: oxc.Node): boolean {
    if (statement.type === 'ImportDeclaration' || TYPE_DECLARATIONS.has(statement.type)) {
      return true;
    }
    if (statement.type !== 'ExpressionStatement') {
      return false;
    }
    const expression = statement.expression;
    return (
      expression.type === 'CallExpression' &&
      expression.callee.type === 'Identifier' &&
      (expression.callee.name === '$effect' || expression.callee.name === '$client')
    );
  }

  /**
   * The awaited memos whose loads start before statements that do not hold
   * them, by the index of the statement that they start after (-1 for the
   * top). Each `await` still waits where it is written. The browser, where
   * the script splits at each `await`, places them as the server does. A
   * load there reads the values of the memos whose loads it waits for as
   * parameters, so one that reads such a memo through a function or another
   * memo starts after that memo's `await`.
   */
  private earlyLoads(
    statements: oxc.Node[],
    scope: Scope,
    splits: boolean,
  ): Map<number, oxc.Node[]> {
    const moved = new Map<number, oxc.Node[]>();
    const server = this.options.mode === 'server';
    if (!server && !splits) {
      return moved;
    }
    // The statements whose every declarator is an awaited memo that the server reads as a memo,
    // and that the browser splits at.
    const loads = new Map<oxc.Node, Declaration[]>();
    const declaredAt = new Map<Declaration, number>();
    for (const [index, statement] of statements.entries()) {
      const blocking = this.blockingDeclarations(statement, true);
      if (
        blocking?.awaited &&
        statement.type === 'VariableDeclaration' &&
        blocking.declarations.length === statement.declarations.length &&
        (server || this.isAllAwaitedMemos(statement, scope))
      ) {
        loads.set(statement, blocking.declarations);
        for (const declaration of blocking.declarations) {
          declaredAt.set(declaration, index);
        }
      }
    }
    if (loads.size === 0) {
      return moved;
    }
    const starts = findLoadStarts(
      statements,
      scope,
      loads,
      (statement) => !this.isQuiet(statement),
    );
    // In the browser, each `await` waits on its own, so the awaits of a run, which the server
    // starts together, start before the first of them. By index, the first of the run.
    const runs = new Map<number, number>();
    if (!server) {
      let members: number[] = [];
      const endRun = (): void => {
        if (members.length > 1) {
          for (const member of members) {
            runs.set(member, members[0]!);
          }
        }
        members = [];
      };
      for (const [index, statement] of statements.entries()) {
        if (this.blockingDeclarations(statement, true)?.awaited) {
          members.push(index);
        } else if (!this.isQuiet(statement)) {
          endRun();
        }
      }
      endRun();
    }
    // The index of the statement that a load reading each memo must start after: the start
    // point of a memo that moves, or the statement of one that stays.
    const placed = new Map<Declaration, number>();
    for (const [index, statement] of statements.entries()) {
      const start = starts.get(statement);
      if (!start) {
        continue;
      }
      // A memo of another load must be declared first.
      let after = start.after;
      for (const memo of start.memos) {
        after = Math.max(after, placed.get(memo) ?? index - 1);
      }
      if (!server) {
        // In the browser, a memo that the load reads other than by its name has its value after
        // its `await`.
        const reads = new Set<Declaration>();
        for (const declaration of loads.get(statement)!) {
          for (const reference of declaration.site?.reads ?? []) {
            reads.add(reference.declaration);
          }
        }
        for (const memo of start.memos) {
          const at = declaredAt.get(memo) ?? -1;
          if (at > after && !reads.has(memo)) {
            after = at;
          }
        }
        this.loadMemos.set(statement, start.memos);
      }
      // The load moves only over a statement that waits: the end of a run of awaits before it,
      // a memo that the markup waits for, or an `await` of the script.
      let ends = false;
      let inRun = false;
      for (let between = after + 1; between < index && !ends; between++) {
        const other = statements[between]!;
        const blocking = this.blockingDeclarations(other, true);
        if (blocking?.awaited) {
          inRun = true;
        } else if (!this.isQuiet(other)) {
          ends = inRun || blocking !== undefined || hasAwait(other);
        }
      }
      const first = runs.get(index);
      if (!ends && first !== undefined) {
        after = Math.max(after, first - 1);
        ends = true;
      }
      // A memo that stays is declared in its own statement, after the loads that start before it.
      const at = ends ? after : index;
      for (const declaration of loads.get(statement)!) {
        placed.set(declaration, at);
      }
      if (ends) {
        const list = moved.get(after) ?? [];
        list.push(statement);
        moved.set(after, list);
      }
    }
    return moved;
  }

  /**
   * Declares the memos of a load that starts early, and starts them. In the browser, the load
   * goes in `$$w_<name>`, which its `await` waits for, and it waits for the loads of the memos
   * that it reads which have not reached their `await`.
   */
  private startLoads(statements: oxc.Node[] | undefined): void {
    for (const statement of statements ?? []) {
      if (this.options.mode === 'client') {
        const declarations = statement.type === 'VariableDeclaration' ? statement.declarations : [];
        for (const declarator of declarations) {
          const declaration = this.awaitedMemos(statement, this.splitScope!)![
            declarations.indexOf(declarator)
          ]!;
          const load = this.source(declarator.init!);
          const waits: string[] = [];
          const names: string[] = [];
          for (const memo of this.loadMemos.get(statement) ?? []) {
            if (this.startedMemos.has(memo) && !this.splitMemos.has(memo)) {
              waits.push(`$$w_${memo.name}`);
              names.push(memo.name);
            }
          }
          const value =
            waits.length > 0
              ? `$$b.after([${waits.join(', ')}], (${names.join(', ')}) => ${load})`
              : `$$b.started(() => ${load})`;
          this.line(`const $$w_${declaration.name} = ${value};`);
          this.startedMemos.add(declaration);
        }
        continue;
      }
      this.raw(this.patch.slice(statement.start, statement.end), statement.start);
      for (const declaration of this.blockingDeclarations(statement)!.declarations) {
        this.line(`$$b.start(${promiseName(declaration.name)});`);
      }
    }
  }

  emitStatements(statements: oxc.Node[], scope: Scope): void {
    let run: Declaration[] = [];
    const endRun = (): void => {
      if (run.length > 0) {
        this.awaitRun(run);
        run = [];
      }
    };
    // In the browser, the script of a render function splits at each `await $memo`. The
    // statements before its last one declare with `let`, so the rest of the render can assign
    // what changed during a wait.
    const splits = this.options.mode === 'client' && scope === this.splitScope;
    const early = this.earlyLoads(statements, scope, splits);
    const started = new Set<oxc.Node>();
    for (const list of early.values()) {
      for (const statement of list) {
        started.add(statement);
      }
    }
    this.startLoads(early.get(-1));
    let lastAwait = -1;
    for (const [index, statement] of statements.entries()) {
      if (splits && this.awaitedMemos(statement, scope)) {
        lastAwait = index;
      }
    }
    // Markup that awaits a memo of the script waits after all of it, and assigns the memo.
    if (splits) {
      for (const declaration of this.markupAwaits(scope)) {
        if (declaration.scope === scope) {
          lastAwait = statements.length;
        }
      }
    }
    const moved = splits ? this.lateFunctions(statements, scope) : new Map<oxc.Node, number>();
    let waits = 0;
    for (const [index, statement] of statements.entries()) {
      if (index > 0) {
        this.startLoads(early.get(index - 1));
      }
      const awaited = splits ? this.awaitedMemos(statement, scope) : undefined;
      if (awaited) {
        this.splitAtAwait(statement as oxc.VariableDeclaration, awaited, scope);
        waits += awaited.filter(Boolean).length;
        // A function that uses a name of this part of the render goes at its start.
        for (const [declaration, at] of moved) {
          if (at === waits) {
            this.raw(this.patch.slice(declaration.start, declaration.end), declaration.start);
          }
        }
        continue;
      }
      if (moved.has(statement)) {
        continue;
      }
      const blocking = this.blockingDeclarations(statement);
      if (blocking?.awaited) {
        if (!started.has(statement)) {
          this.raw(this.patch.slice(statement.start, statement.end), statement.start);
        }
        run.push(...blocking.declarations);
        continue;
      }
      // A statement that runs nothing on the server does not end a run.
      if (this.options.mode === 'server' && this.isQuiet(statement)) {
        continue;
      }
      endRun();
      if (blocking) {
        this.raw(this.patch.slice(statement.start, statement.end), statement.start);
        for (const declaration of blocking.declarations) {
          this.awaitHeld(declaration);
        }
        continue;
      }
      if (statement.type === 'ExpressionStatement') {
        const expression = statement.expression;
        const name =
          expression.type === 'CallExpression' && expression.callee.type === 'Identifier'
            ? expression.callee.name
            : undefined;
        if (name === '$effect' || name === '$client') {
          continue;
        }
        if (name === '$title' && expression.type === 'CallExpression' && expression.arguments[0]) {
          this.line(`${this.helper('title')}(${this.source(expression.arguments[0])});`);
          continue;
        }
        if (name === '$setContext' && expression.type === 'CallExpression') {
          const [context, value] = expression.arguments;
          if (context && value) {
            const target = this.scopeVar(instanceScope(this.plan, scope));
            this.line(
              `${this.helper('provide')}(${this.source(context)}, ${this.providedValue(value, scope)}, ${target});`,
            );
          }
          continue;
        }
      }
      if (statement.type === 'VariableDeclaration' && this.emitContexts(statement, scope)) {
        continue;
      }
      if (statement.type === 'ImportDeclaration' || TYPE_DECLARATIONS.has(statement.type)) {
        continue;
      }
      if (this.options.mode === 'client') {
        if (this.isServerStatement(statement)) {
          // Server functions are stubs at the top of the module.
          continue;
        }
        if (!this.options.functions && this.isFunctionStatement(statement)) {
          // Client functions are module functions in the client module.
          continue;
        }
      }
      let code = this.patch.slice(statement.start, statement.end);
      let partial = false;
      if (this.options.mode === 'client' && statement.type === 'VariableDeclaration') {
        // The browser follows the server: a memo that no browser code reads is not computed.
        const kept: string[] = [];
        for (const declarator of statement.declarations) {
          const declaration =
            declarator.id.type === 'Identifier'
              ? scope.declarations.get(declarator.id.name)
              : undefined;
          if (!declaration || !this.plan.graph.unread.has(declaration)) {
            kept.push(this.patch.slice(declarator.start, declarator.end));
          }
        }
        if (kept.length === 0) {
          continue;
        }
        if (kept.length < statement.declarations.length) {
          // The kept slices of the patch carry their source markers, which map the line. `raw`
          // takes the offset only to strip the indent of later lines.
          code = `${statement.kind} ${kept.join(', ')};`;
          partial = true;
        }
      }
      const waited = index < lastAwait && statement.type === 'VariableDeclaration';
      const refreshed =
        statement.type === 'VariableDeclaration' && this.keyword(statement) === 'let';
      if ((waited || refreshed) && statement.type === 'VariableDeclaration') {
        if (statement.kind === 'const') {
          // The patch can rewrite the keyword, so a statement that is whole starts at its offset.
          code = partial
            ? `let${code.slice('const'.length)}`
            : `let${this.patch.slice(statement.start + 'const'.length, statement.end)}`;
        }
      }
      if (waited) {
        for (const declaration of scope.declarations.values()) {
          if (
            declaration.range.start >= statement.start &&
            declaration.range.end <= statement.end
          ) {
            this.reassignable.add(declaration);
          }
        }
      }
      this.raw(code, statement.start);
      if (this.options.mode === 'client' && statement.type === 'VariableDeclaration') {
        this.watchUnreadMemos(statement, scope, splits);
      }
    }
    endRun();
  }

  /**
   * Emits a body that renders inline, in the function of the markup around it. In the browser,
   * a body that waits at `await` renders through a function of its own, which can split.
   */
  private emitInlineBody(body: Body): void {
    const own = this.plan.bodyScopes.get(body)!;
    if (
      this.options.mode !== 'client' ||
      !this.options.hoist ||
      !this.splitsScript(body, own, own)
    ) {
      this.emitBody(body);
      return;
    }
    const fn = this.bodyFunction('', () => this.emitBody(body), own);
    this.code(`$$b.nodes($$b.branchNodes(undefined, undefined, 0, [${fn}]))`);
  }

  /** True when the script of a body splits its render function at `await $memo`. */
  private splitsScript(body: Body, scope: Scope, splitScope = this.splitScope): boolean {
    if (this.options.mode !== 'client' || scope !== splitScope) {
      return false;
    }
    for (const statement of body.script?.program.body ?? []) {
      if (this.awaitedMemos(statement, scope)) {
        return true;
      }
    }
    return this.markupAwaits(scope).length > 0;
  }

  /** The memos that the markup of a scope awaits, which no split before it waited for. */
  private markupAwaits(scope: Scope): Declaration[] {
    const result: Declaration[] = [];
    for (const site of this.plan.graph.model.sites) {
      if (site.scope !== scope || !MARKUP_SITES.has(site.kind)) {
        continue;
      }
      for (const read of site.reads) {
        const declaration = read.declaration;
        if (
          read.await &&
          isMemo(declaration) &&
          !this.splitMemos.has(declaration) &&
          !result.includes(declaration)
        ) {
          result.push(declaration);
        }
      }
    }
    return result;
  }

  /**
   * In the browser, markup that reads a memo with `await` waits for it at the start of the
   * markup, after the script, as the server waits for the memos that a `#loading` body reads at
   * its start. A memo of the scope is assigned its value. One of a scope around it is a constant
   * of the rest, with the value, since the scope that waits holds it after its slots.
   */
  private awaitMarkup(scope: Scope, end: number): void {
    if (this.options.mode !== 'client' || scope !== this.splitScope) {
      return;
    }
    const slots = this.plan.scopes.get(scope)?.slots ?? [];
    for (const declaration of this.markupAwaits(scope)) {
      const own = declaration.scope === scope;
      let at = own ? slots.indexOf(declaration) : -1;
      if (at === -1) {
        at = this.slotlessWait(scope, declaration);
      }
      const values: string[] = [];
      const names: string[] = [];
      for (const [slot, declared] of slots.entries()) {
        const before = declared.range.start < end;
        values[slot] = before ? declared.name : '';
        names[slot] = before && this.reassignable.has(declared) ? declared.name : '';
      }
      values[at] = declaration.name;
      names[at] = own ? declaration.name : '';
      while (values.at(-1) === '') {
        values.pop();
      }
      while (names.at(-1) === '') {
        names.pop();
      }
      this.openRest(
        `return $$b.wait(${this.scopeVar(scope)}, [${values.join(', ')}], ${at}, ($$v) => {`,
      );
      if (names.length > 0) {
        this.line(`[${names.join(', ')}] = $$v;`);
      }
      if (!own) {
        // A pattern, as a clone of the rest reads the value, not the name of the scope around.
        this.line(
          `${this.keyword(declaration.range)} [${','.repeat(at)}${declaration.name}] = $$v;`,
        );
      }
      this.splitMemos.add(declaration);
    }
  }

  /** The awaited memos that the declarators of a statement declare, by declarator. */
  /** True when every declarator of a statement is an awaited memo. */
  private isAllAwaitedMemos(statement: oxc.Node, scope: Scope): boolean {
    const awaited = this.awaitedMemos(statement, scope);
    if (!awaited) {
      return false;
    }
    for (const declaration of awaited) {
      if (!declaration) {
        return false;
      }
    }
    return true;
  }

  /**
   * True when every read of a memo drops its promise: the reader is a memo that is not declared,
   * or the read awaits the memo and is not the whole value of another memo.
   */
  private isEveryReadDropped(declaration: Declaration): boolean {
    for (const read of declaration.reads) {
      const dropped =
        (read.site.kind === 'memo' && this.plan.graph.unread.has(read.site.declaration!)) ||
        (read.await &&
          (read.site.kind !== 'memo' ||
            read.site.node.start !== read.await.start ||
            read.site.node.end !== read.await.end));
      if (!dropped) {
        return false;
      }
    }
    return true;
  }

  /**
   * The functions of the script that use a name declared after an `await $memo`, with the number
   * of awaits before the part of the render that declares the last of those names. A function is
   * a function declaration or a `const` or `let` that holds an arrow or function expression.
   * The rest of the render after an `await` is a function of its own, so a function declared
   * before it cannot see its names. Such a function moves to the start of that part. A function
   * that uses a moved function moves with it. A variable function that code before that part
   * reads stays, as it cannot be read there, and so does a function that uses it.
   */
  private lateFunctions(statements: oxc.Node[], scope: Scope): Map<oxc.Node, number> {
    // The number of awaits before each statement.
    const before: number[] = [];
    let waits = 0;
    for (const statement of statements) {
      before.push(waits);
      waits += this.awaitedMemos(statement, scope)?.filter(Boolean).length ?? 0;
    }
    if (waits === 0 || !this.options.functions) {
      return new Map();
    }
    const indexOf = (range: { start: number; end: number }): number =>
      statements.findIndex(
        (statement) => statement.start <= range.start && range.end <= statement.end,
      );
    // The declarations that each candidate holds, and the declarations that its code uses. The
    // analysis resolves each name by its scope, so a local that shadows a name does not count.
    const held = new Map<oxc.Node, Declaration[]>();
    const uses = new Map<oxc.Node, Set<Declaration>>();
    for (const statement of statements) {
      let declarations: Declaration[] = [];
      if (statement.type === 'FunctionDeclaration' && statement.id) {
        declarations = [scope.declarations.get(statement.id.name)].filter((d) => d !== undefined);
      } else if (
        statement.type === 'VariableDeclaration' &&
        (statement.kind === 'const' || statement.kind === 'let') &&
        statement.declarations.every(
          (declarator) =>
            declarator.id.type === 'Identifier' &&
            (declarator.init?.type === 'ArrowFunctionExpression' ||
              declarator.init?.type === 'FunctionExpression'),
        )
      ) {
        for (const declarator of statement.declarations) {
          const declaration = scope.declarations.get((declarator.id as oxc.IdentifierName).name);
          if (declaration) {
            declarations.push(declaration);
          }
        }
      }
      if (declarations.length === 0 || this.isServerStatement(statement)) {
        continue;
      }
      const used = new Set<Declaration>();
      for (const declaration of declarations) {
        const site = declaration.site;
        for (const reference of [...(site?.reads ?? []), ...(site?.writes ?? [])]) {
          used.add(reference.declaration);
        }
        for (const call of site?.calls ?? []) {
          used.add(call);
        }
      }
      held.set(statement, declarations);
      uses.set(statement, used);
    }
    const owner = new Map<Declaration, oxc.Node>();
    for (const [statement, declarations] of held) {
      for (const declaration of declarations) {
        owner.set(declaration, statement);
      }
    }
    const blocked = new Set<oxc.Node>();
    for (;;) {
      const moved = new Map<oxc.Node, number>();
      const partOf = (statement: oxc.Node): number =>
        moved.get(statement) ?? before[statements.indexOf(statement)]!;
      // A function's part only grows, so the loop ends.
      let changed = true;
      while (changed) {
        changed = false;
        for (const [statement, used] of uses) {
          if (blocked.has(statement)) {
            continue;
          }
          let part = partOf(statement);
          for (const declaration of used) {
            const other = owner.get(declaration);
            let at: number | undefined;
            if (other) {
              at = partOf(other);
            } else if (declaration.scope === scope) {
              at = before[indexOf(declaration.range)];
            }
            if (at !== undefined && at > part) {
              part = at;
            }
          }
          if (part > partOf(statement)) {
            moved.set(statement, part);
            changed = true;
          }
        }
      }
      // A variable that code before its new part reads cannot move.
      let stuck = false;
      for (const [statement, declarations] of held) {
        const at = moved.get(statement);
        if (at === undefined || statement.type !== 'VariableDeclaration') {
          continue;
        }
        for (const declaration of declarations) {
          for (const reference of declaration.reads) {
            const reader = indexOf(reference.range);
            if (reader !== -1 && partOf(statements[reader]!) < at) {
              blocked.add(statement);
              stuck = true;
            }
          }
        }
      }
      if (!stuck) {
        return moved;
      }
    }
  }

  private awaitedMemos(statement: oxc.Node, scope: Scope): (Declaration | undefined)[] | undefined {
    if (statement.type !== 'VariableDeclaration') {
      return undefined;
    }
    const awaited: (Declaration | undefined)[] = [];
    let any = false;
    for (const declarator of statement.declarations) {
      const declaration =
        declarator.init?.type === 'AwaitExpression' && declarator.id.type === 'Identifier'
          ? scope.declarations.get(declarator.id.name)
          : undefined;
      const found =
        declaration && isMemo(declaration) && declaration.awaited ? declaration : undefined;
      awaited.push(found);
      any ||= found !== undefined;
    }
    return any ? awaited : undefined;
  }

  /**
   * The index at which a memo without a slot waits. Each such memo of a scope gets its own,
   * past the slots, so a later wait does not take the promise that an earlier one stored.
   */
  private slotlessWait(scope: Scope, declaration: Declaration): number {
    let waits = this.slotlessWaits.get(scope);
    if (!waits) {
      waits = new Map();
      this.slotlessWaits.set(scope, waits);
    }
    let at = waits.get(declaration);
    if (at === undefined) {
      // The keys of `#key` blocks sit after the slots in the state of a resumed scope.
      const slots = this.plan.scopes.get(scope)?.slots ?? [];
      at = slots.length + listSentKeys(this.plan, scope).length + waits.size;
      waits.set(declaration, at);
    }
    return at;
  }

  /**
   * In the render module, a declaration of `await $memo(...)` ends the code that runs now: the
   * rest of the render goes in `$$b.wait`, which gets the slots that the code so far set, with
   * the load at the slot of the memo. The memo is a `let` before the call, so a function
   * declared before the `await` reads it, and the rest assigns it and the slots that can change
   * during the wait, such as props.
   */
  private splitAtAwait(
    statement: oxc.VariableDeclaration,
    awaited: (Declaration | undefined)[],
    scope: Scope,
  ): void {
    const slots = this.plan.scopes.get(scope)?.slots ?? [];
    for (const [index, declarator] of statement.declarations.entries()) {
      const declaration = awaited[index];
      if (!declaration) {
        this.line(`${statement.kind} ${this.source(declarator)};`);
        continue;
      }
      // A memo that no update reads has no slot, so it waits past the last one.
      let at = slots.indexOf(declaration);
      if (at === -1) {
        at = this.slotlessWait(scope, declaration);
      }
      // The slots that the code before the `await` declared. The others are holes until the
      // rest sets them. The rest assigns those that the code declared with `let`.
      const values: string[] = [];
      const names: string[] = [];
      for (const [slot, declared] of slots.entries()) {
        const before = declared.range.start < declarator.start;
        values[slot] = before ? declared.name : '';
        names[slot] = before && this.reassignable.has(declared) ? declared.name : '';
      }
      values[at] = this.startedMemos.has(declaration)
        ? `$$w_${declaration.name}`
        : this.source(declarator.init!);
      names[at] = declaration.name;
      while (values.at(-1) === '') {
        values.pop();
      }
      while (names.at(-1) === '') {
        names.pop();
      }
      this.line(`let ${declaration.name};`);
      this.openRest(
        `return $$b.wait(${this.scopeVar(scope)}, [${values.join(', ')}], ${at}, ($$v) => {`,
      );
      this.line(`[${names.join(', ')}] = $$v;`);
      this.reassignable.add(declaration);
      this.splitMemos.add(declaration);
    }
  }

  /**
   * In the browser, a memo that only `await` reads has no slot, so no load takes its promise.
   * The server waits at the `await` and throws the error there, so the rejection goes to the
   * nearest `#try`, which is where a memo that throws sends its error. A memo that always gives a
   * primitive, such as `count * 2`, is never a promise, unless it has `await` inside. `await memo`
   * compiles to a plain read of the promise, which drops it, unless the read is the whole value of
   * another memo, as in `$memo(await memo)`, which then holds the same promise. A memo that
   * nothing reads is not declared (`Graph.unread`), and neither is one that only such a memo reads.
   */
  private watchUnreadMemos(
    statement: oxc.VariableDeclaration,
    scope: Scope,
    splits: boolean,
  ): void {
    // Markup that awaits a memo waits for it at its start, which handles its rejection.
    const awaited = splits ? this.markupAwaits(scope) : [];
    for (const declarator of statement.declarations) {
      const declaration =
        declarator.id.type === 'Identifier'
          ? scope.declarations.get(declarator.id.name)
          : undefined;
      if (
        declaration &&
        !awaited.includes(declaration) &&
        (declaration.kind === 'memo' || declaration.kind === 'async-memo') &&
        !this.plan.graph.unread.has(declaration) &&
        this.isEveryReadDropped(declaration) &&
        slotIndex(this.plan, declaration) === -1 &&
        !isNeverPromise(declaration)
      ) {
        const target = this.scopeVar(instanceScope(this.plan, scope));
        this.line(`$$b.unreadMemo(${target}, ${declaration.name});`);
      }
    }
  }

  private source(node: { start: number; end: number }): string {
    return this.patch.slice(node.start, node.end);
  }

  /**
   * The fallback of a context read, which the runtime uses only when no provider is above. A
   * literal is passed as it is, and other code as a function, so it runs only then.
   */
  private fallback(node: oxc.Node): string {
    const code = this.source(node);
    return isFallbackLiteral(node) ? code : `() => (${code})`;
  }

  /**
   * Writes the declarations of a statement that reads contexts or creates
   * IDs, one per line. Returns false if the statement does neither.
   */
  private emitContexts(statement: oxc.VariableDeclaration, scope: Scope): boolean {
    let special = false;
    for (const declarator of statement.declarations) {
      if (specialCall(declarator)) {
        special = true;
        break;
      }
    }
    if (!special) {
      return false;
    }
    const target = this.scopeVar(instanceScope(this.plan, scope));
    for (const declarator of statement.declarations) {
      const init = guardedRead(declarator.init) as oxc.CallExpression;
      const call = specialCall(declarator);
      const declaration =
        declarator.id.type === 'Identifier'
          ? scope.declarations.get(declarator.id.name)
          : undefined;
      // A guarded read of a store is `undefined` when the optional value in its test is.
      const guard = declaration?.guard;
      const ask = guard ? `${this.source(guard)} ? ` : '';
      const otherwise = guard ? ' : undefined' : '';
      if (call === '$id' && declaration?.idIndex !== undefined) {
        this.line(
          `const ${declaration.name} = ${this.helper('id')}(${target}, ${declaration.idIndex});`,
        );
        continue;
      }
      if (call === '$isPassed' && declaration?.passedKey !== undefined) {
        // The props as the caller passed them, before defaults apply.
        this.line(
          `const ${declaration.name} = ${JSON.stringify(declaration.passedKey)} in $$props;`,
        );
        continue;
      }
      if (call === '$store' && declaration?.store && declarator.id.type === 'Identifier') {
        // `$store(source)`: the source is a context, a store, or an object that holds the store at
        // `path`. `link` is the place of its import among the exports `z` of the update part.
        const { source, path, link, write, sent, fallback } = declaration.store;
        const slot = slotIndex(this.plan, declaration);
        // The server names a sent value that holds a store of another library.
        const named = this.options.mode === 'server' && sent ? JSON.stringify(sent) : undefined;
        const rest = [
          path === undefined ? undefined : JSON.stringify(path),
          link === undefined ? undefined : String(link),
          write ? 'true' : undefined,
          fallback ? this.fallback(fallback) : named,
        ];
        while (rest.length > 0 && rest.at(-1) === undefined) {
          rest.pop();
        }
        const more = rest.map((item) => `, ${item ?? 'undefined'}`).join('');
        this.line(
          `${this.keyword(declarator.id)} ${declarator.id.name} = ${ask}${this.helper('consumeStore')}(${this.source(source)}, ${target}, ${slot}${more})${otherwise};`,
        );
        continue;
      }
      let context: string | undefined;
      if (call && BUILT_IN_CONTEXTS[call]) {
        context = BUILT_IN_CONTEXTS[call];
      } else if (call === '$getContext' && init.arguments[0]) {
        context = this.source(init.arguments[0]);
      }
      if (!context || declarator.id.type !== 'Identifier') {
        this.line(`${statement.kind} ${this.source(declarator)};`);
        continue;
      }
      const slot = declaration ? slotIndex(this.plan, declaration) : -1;
      // The slot of `$route` and `$navigation` is recorded, so navigation reaches it on the
      // client. The value of `$getContext` is read once, and a fallback is the third argument.
      let more = '';
      if (slot !== -1 && BUILT_IN_CONTEXTS[call ?? '']) {
        more = `, undefined, ${slot}`;
      } else if (call === '$getContext' && init.arguments.length > 1) {
        more = `, ${this.fallback(init.arguments[1]!)}`;
      }
      this.line(
        `${this.keyword(declarator.id)} ${declarator.id.name} = ${ask}${this.helper('consume')}(${context}, ${target}${more})${otherwise};`,
      );
    }
    return true;
  }

  private isServerStatement(statement: oxc.Node): boolean {
    const nodes: (oxc.Node | null | undefined)[] = [];
    if (statement.type === 'VariableDeclaration') {
      for (const declarator of statement.declarations) {
        nodes.push(declarator.init);
      }
    } else {
      nodes.push(statement);
    }
    for (const node of nodes) {
      if (!node || this.sitesByNode.get(node)?.kind !== 'server-function') {
        return false;
      }
    }
    return true;
  }

  private isFunctionStatement(statement: oxc.Node): boolean {
    if (statement.type === 'FunctionDeclaration') {
      return true;
    }
    if (statement.type !== 'VariableDeclaration') {
      return false;
    }
    for (const declarator of statement.declarations) {
      const init = declarator.init;
      if (init?.type !== 'ArrowFunctionExpression' && init?.type !== 'FunctionExpression') {
        return false;
      }
    }
    return true;
  }

  /** Emits `<template>` markers for the `$client` callbacks of a scope. */
  private emitClientAnchors(scope: Scope): void {
    for (const site of this.plan.graph.model.sites) {
      if (site.kind !== 'client' || site.scope !== scope) {
        continue;
      }
      const anchor = this.anchor(scope, site)!;
      this.html('<template b-b="');
      this.code(anchor.scope);
      this.html(
        `:${anchor.index}" b-client="${site.trigger}=${this.plan.id}#${this.plan.symbols.get(site)}"`,
      );
      // A callback that reads an element of this scope through `ref` runs when that element
      // comes into view, instead of the first element of the scope.
      const near = site.trigger === 'visible' ? this.refElement(site, scope) : undefined;
      if (near !== undefined) {
        this.html(' b-near="');
        this.code(anchor.scope);
        this.html(`:${near}"`);
      } else if (site.trigger === 'visible' && this.options.mode === 'server') {
        // A signal that a component gets with `ref=$bind(name)` waits for the element it forwards.
        const forwarded = this.forwardedSignal(site, scope);
        if (forwarded) {
          this.code(`$$ctx.near(${anchor.scope}, ${slotIndex(this.plan, forwarded)})`);
        }
      }
      this.html('></template>');
    }
  }

  /** The code of the `b-r` attribute of an element that has `ref=$bind(name)` with a prop. */
  private forwardedRef(node: ElementNode): string | undefined {
    if (this.options.mode !== 'server') {
      return undefined;
    }
    for (const attribute of node.attributes) {
      const declaration = attribute.kind === 'ref' ? this.refTargets.get(attribute) : undefined;
      if (declaration?.kind === 'prop') {
        const scope = this.scopeVar(instanceScope(this.plan, declaration.scope));
        return `$$ctx.refKey(${scope}, ${slotIndex(this.plan, declaration)})`;
      }
    }
    return undefined;
  }

  /** The signal of `scope` that a site reads, which a component may forward its element to. */
  private forwardedSignal(site: Site, scope: Scope): Declaration | undefined {
    for (const read of site.reads) {
      const declaration = read.declaration;
      if (declaration.scope !== scope || declaration.kind !== 'signal') {
        continue;
      }
      for (const binding of this.plan.graph.model.bindings) {
        if (binding.declaration === declaration && !binding.setter) {
          return declaration;
        }
      }
    }
    return undefined;
  }

  /** The anchor of the first element of `scope` that a site reads through `ref`. */
  private refElement(site: Site, scope: Scope): number | undefined {
    for (const read of site.reads) {
      for (const ref of read.declaration.refs) {
        const index = ref.scope === scope ? this.plan.anchors.get(ref.element) : undefined;
        if (index !== undefined) {
          return index;
        }
      }
    }
    return undefined;
  }

  /** Emits the content of the component, without creating its scope. */
  emitComponentContent(setup: oxc.Node[]): void {
    const component = this.plan.graph.model.component;
    if (this.plan.styles.css) {
      const id = JSON.stringify(this.plan.id);
      if (this.plan.styleFiles) {
        // The stylesheet is an asset of the build. The server links it in the head at the first
        // instance; the browser has it from the page or the bundle.
        if (this.options.mode !== 'client') {
          this.code(`${this.helper('style')}(${id})`);
        }
      } else if (this.options.mode === 'client') {
        // The stylesheet is written once per page, before the first instance. The browser adds
        // it to the head, so it is not in the markup.
        this.line(`${this.helper('style')}(${id}, $$css);`);
      } else {
        this.code(`${this.helper('style')}(${id}, $$css)`);
      }
    }
    this.emitStatements(setup, component);
    this.awaitMarkup(component, this.file.instanceScript?.program.end ?? 0);
    this.emitBound(component);
    for (const template of this.file.templates) {
      this.emitTemplate(template);
    }
    this.emitClientAnchors(component);
    this.emitNodes(this.file.children, component);
    this.emitSlots(component);
    this.flush();
  }

  /**
   * Emits a body: its scope, script, templates, markup and slots. `markup` writes what goes
   * before the markup, after the script.
   */
  emitBody(body: Body, createScope = true, markup?: () => void): void {
    const base = this.bodyBase;
    // The elements of the body that no element of it contains are its top-level elements.
    this.bodyBase = this.nesting;
    this.emitBodyContent(body, createScope, markup);
    this.bodyBase = base;
  }

  private emitBodyContent(body: Body, createScope: boolean, markup?: () => void): void {
    const scope = this.plan.bodyScopes.get(body)!;
    const plan = this.plan.scopes.get(scope)!;
    // A body that waits holds its slots in its scope while it waits.
    if ((plan.needsId || this.splitsScript(body, scope)) && createScope) {
      this.createScope(scope);
    }
    if (body.script) {
      this.emitStatements(body.script.program.body, scope);
    }
    this.awaitMarkup(scope, body.script?.program.end ?? body.start);
    markup?.();
    for (const template of body.templates) {
      this.emitTemplate(template);
    }
    this.emitClientAnchors(scope);
    this.emitNodes(body.children, scope);
    this.emitSlots(scope);
  }

  /**
   * On the server, the scope and slot of the list of a `#for` whose list is
   * a signal, memo or prop of an enclosing scope that the client gets, as an
   * expression. The client then takes each item from that list, and the
   * server does not write it. The server checks that each item is the value
   * of the list at its position before it leaves one out.
   */
  private itemSource(block: ForBlock | RepeatBlock): string | undefined {
    if (
      this.options.mode !== 'server' ||
      block.kind !== 'for' ||
      block.list.ast.type !== 'Identifier' ||
      block.item.type !== 'Identifier' ||
      !this.plan.anchors.has(block)
    ) {
      return undefined;
    }
    const scope = this.plan.bodyScopes.get(block.body)!.parent!;
    const declaration = lookup(scope, block.list.ast.name);
    if (!declaration || !['signal', 'memo', 'prop'].includes(declaration.kind)) {
      return undefined;
    }
    // A template renders anywhere, so its scopes are not the ones around its markup.
    for (let current: Scope | undefined = scope; current; current = current.parent) {
      if (current.kind === 'template') {
        return undefined;
      }
      if (current === declaration.scope) {
        break;
      }
    }
    const slot = this.plan.scopes.get(declaration.scope)?.slots.indexOf(declaration) ?? -1;
    return slot === -1 ? undefined : `[${this.scopeVar(declaration.scope)}, ${slot}]`;
  }

  /**
   * Emits one item of `#for` or `#repeat`, given expressions for the item and
   * its index, and on the server the scope and slot of its list.
   */
  emitItem(block: ForBlock | RepeatBlock, item: string, index: string, source?: string): void {
    const scope = this.plan.bodyScopes.get(block.body)!;
    // An item whose markup is one element is marked by the element's `b-b`.
    const anchored = this.plan.anchors.has(block) && !this.plan.elementItems.has(block);
    if (block.kind === 'for') {
      this.line(
        `${this.keyword(block.item)} ${copy(this.file.source, block.item.start, block.item.end)} = ${item};`,
      );
    }
    if (block.index) {
      this.line(`${this.keyword(block.index)} ${block.index.name} = ${index};`);
    }
    // An item that waits at `await $memo` has its value before the wait, as the range of the
    // wait marks the item, and its start marker is in the rest of the render.
    const splits = this.splitsScript(block.body, scope);
    if (this.plan.scopes.get(scope)!.needsId || splits) {
      this.createScope(scope);
    }
    const from = source ? `, ${source}` : '';
    const setItem = `${this.helper('item')}(${this.scopeVar(scope)}, ${item}${from});`;
    if (splits && this.plan.anchors.has(block)) {
      this.line(setItem);
    }
    const open = (): void => {
      if (anchored) {
        this.html('<!--i');
        this.code(this.scopeVar(scope));
        this.html('-->');
      }
    };
    if (!splits) {
      open();
    }
    this.emitBody(block.body, false, splits ? open : undefined);
    if (this.plan.anchors.has(block) && !splits) {
      this.line(setItem);
    }
    if (anchored) {
      this.html('<!--/i-->');
    }
  }

  /**
   * In the body of a template of the browser, the names of its parameters that are text by their
   * type. Another value can be children or a template, which an insert renders where it is, so it
   * gets the scope of its place if the template renders from HTML.
   */
  private templateText: Set<string> | undefined;

  /** The start of the mark that an insert that may hold nodes gets in a template. */
  private readonly mark: string;

  /** The inserts of the template that have a scope, which hold a place when it renders from HTML. */
  private templateInserts = 0;

  emitTemplate(template: TemplateDecl): void {
    const first = template.params[0];
    const last = template.params.at(-1);
    const params = first && last ? copy(this.file.source, first.start, last.end) : '';
    const type = this.options.mode === 'server' ? ': Promise<$$b.Raw>' : '';
    const scope = this.plan.bodyScopes.get(template.body)!;
    // A call of a template makes a call that each insert renders, or updates in place with the
    // arguments, so each insert has its own scope on the server and in the browser, and the page
    // state can send the call. The template's code is `name$`.
    const call = templateArgs(this.plan, this.file.source, scope);
    const name = `${template.name}$`;
    // Each argument is passed with the default value that the parameter gives it.
    const own = call?.names ? call.params : '...$$a';
    const given = call?.names ? `[${call.names.join(', ')}]` : '$$a';
    const owner = this.scopeVar(instanceScope(this.plan, scope.parent!));
    const ref = JSON.stringify(`${this.plan.id}#T${scope.id}`);
    this.line(
      `function ${template.name}(${own}) { return $$b.templateCall(${ref}, ${owner}, ${name}, ${given}); }`,
    );
    this.line(`${this.async}function ${name}(${params})${type} {`);
    const fn = this.currentFn;
    this.line(`let $$html = '';`);
    // A template can render anywhere, so its elements get the style variables.
    this.templateText =
      this.options.mode === 'client' ? textParameters(template.params) : undefined;
    const from = this.lines.length;
    this.templateInserts = 0;
    this.atTopLevel(() => this.emitBody(template.body), '0');
    this.templateText = undefined;
    this.flush();
    // The output names the template's scope, which the insert links to where it is called.
    const at = this.plan.scopes.get(scope)!.needsId ? `, ${this.scopeVar(scope)}` : '';
    // In the browser, the template clones its markup when it can. A template can be called
    // anywhere, so one whose top element is SVG or HTML by where it goes (`<a>`) renders from
    // HTML, which the insert parses in its own context.
    const cloned =
      this.options.mode === 'client' &&
      this.options.hoist !== undefined &&
      !hasAmbiguousTop(template.body.children) &&
      cloneLines(this, this.options.hoist, fn, template.body);
    // The marks of the inserts that may hold nodes: the scope of their place for HTML, none for a clone.
    const marks = new RegExp(`${this.mark.replace(/[$*/]/g, '\\$&')}([^*]*)\\*/`, 'g');
    let places = false;
    for (let index = from; index < this.lines.length; index++) {
      this.lines[index] = this.lines[index]!.replace(marks, (_, scope: string) => {
        places ||= !cloned;
        return cloned ? '' : `, ${scope}`;
      });
    }
    if (!cloned) {
      // A template that renders from HTML holds a place for the nodes of a component, a dynamic
      // tag or a block, and for an insert that has a scope. The browser needs the code that
      // parses them. The parts are code, not the text that the markup writes.
      for (const flush of this.flushes) {
        for (const part of flush.parts) {
          places ||= flush.line >= from && 'code' in part && PLACES.test(part.code);
        }
      }
      places ||= this.templateInserts > 0;
      this.plan.rawPlaces ||= places && this.options.mode === 'client';
    }
    this.line(cloned ? `return $$b.rawNodes($$f${at});` : `return $$b.raw($$html${at});`);
    this.close();
  }

  // Markup

  emitNodes(nodes: Markup[], scope: Scope): void {
    for (const node of nodes) {
      this.emitNode(node, scope);
    }
  }

  /**
   * A render helper: a method of the render context on the server, and an
   * export of the core on the client, where a build keeps only the helpers
   * that its components call.
   */
  private helper(name: string): string {
    return this.options.mode === 'server' ? `$$ctx.${name}` : `$$b.${CLIENT_HELPERS[name]!}`;
  }

  private emitNode(node: Markup, scope: Scope): void {
    switch (node.kind) {
      case 'text':
        this.html(cleanText(node.value));
        return;
      case 'insert': {
        const anchor = this.anchor(scope, node);
        // On the server, the insert knows where it is, for markup that renders there, such as children.
        // In the browser, only a prop can hold children, which render where they are inserted.
        // A value that reads a prop can be children, or a template that a prop holds, such as
        // `{item(label)}`, which render where they are inserted too.
        const site = this.sitesByNode.get(node.expression.ast);
        const readsProp = readsProps(site);
        // Children in a table body or a list get the tag of the spacers of a windowed list in them.
        const spacer = this.parentSpacer();
        // On the server, children also get the anchor of the insert, so the browser knows that
        // the server rendered them here.
        const server = this.options.mode === 'server' && readsProp;
        let rest = server && spacer !== undefined ? `, ${JSON.stringify(spacer)}` : '';
        if (server && anchor) {
          rest = `${rest || ', undefined'}, ${anchor.index}`;
        }
        // Raw HTML here can print between markers, which the page state reads back, when the
        // place is 1. Children inserted here render at this place. See `Context.printRaw`.
        const place = this.place();
        if (place !== '0') {
          this.plan.printed = true;
          const tag = server && spacer !== undefined ? JSON.stringify(spacer) : 'undefined';
          const index = server && anchor ? String(anchor.index) : 'undefined';
          rest = `, ${tag}, ${index}, ${place}`;
        }
        const at =
          // The output of a template links its scope to this insert, so a `#try` here catches
          // its errors. A function can return the output of one too.
          this.options.mode === 'server' || readsProp || callsTemplate(site)
            ? `, ${this.ctxArgument}, ${this.scopeVar(instanceScope(this.plan, scope))}${rest}`
            : '';
        // A primitive renders as text, so it needs neither the place of the insert nor an await.
        const inner = this.pended(this.expression(node.expression), node.expression, scope);
        // In a template of the browser, a value that may hold nodes gets a mark, which becomes the
        // scope of its place when the template renders from HTML: its insert holds a place there.
        // A template that clones has no insert, so the mark goes.
        const mark =
          this.templateText && at === '' && !isText(node.expression.ast, this.templateText)
            ? `${this.mark}${this.ctxArgument}, ${this.scopeVar(instanceScope(this.plan, scope))}*/`
            : '';
        if (this.templateText && (at !== '' || mark !== '')) {
          this.templateInserts++;
        }
        const value = this.isPrimitiveInsert(node.expression)
          ? `$$b.insert(${inner})`
          : this.ready(`$$b.insert(${inner}${at}${mark})`);
        // A literal renders when the component compiles.
        const text = literalText(node.expression.ast);
        const settled = this.settledMemos(
          [node.expression],
          scope,
          !this.promiseScope(node.expression, scope),
        );
        const promise = this.promiseScope(node.expression, scope);
        const emitValue = (): void =>
          text === undefined ? this.code(value, settled, promise) : this.html(text);
        // An insert that is the whole content of its element updates through the element's anchor.
        if (anchor && !this.plan.contents.has(node)) {
          this.html('<!--t');
          this.code(anchor.scope);
          this.html(`:${anchor.index}-->`);
          emitValue();
          this.html('<!--/t-->');
        } else {
          emitValue();
        }
        return;
      }
      case 'element':
        this.emitElement(node, scope);
        return;
      case 'component':
        this.emitComponent(node, scope);
        return;
      case 'dynamic':
        this.emitDynamic(node, scope);
        return;
      case 'fragment':
        // `#reveal` orders the `#loading` bodies that stream from the server. Markup that the
        // browser renders has no stream, so its children render as they are.
        if (node.reveal && this.options.mode === 'server') {
          this.line(
            `$$ctx.revealStart(${JSON.stringify(node.reveal.order)}, ${node.reveal.collapsed});`,
          );
          this.emitNodes(node.children, scope);
          this.line('$$ctx.revealEnd();');
          return;
        }
        // In the browser, the `#loading` blocks that the body renders join a group of the block,
        // also those of the components inside it.
        if (node.reveal && this.options.mode === 'client' && mayReveal(node.children)) {
          const body = this.bodyFunction('', () => this.emitNodes(node.children, scope));
          this.code(
            `$$b.nodes($$b.reveal(${JSON.stringify(node.reveal.order)}, ${node.reveal.collapsed}, ${body}))`,
          );
          return;
        }
        this.emitNodes(node.children, scope);
        return;
      case 'listener': {
        const anchor = this.anchor(scope, node)!;
        const events: string[] = [];
        for (const attribute of node.attributes) {
          events.push(this.eventEntry(attribute));
        }
        this.html('<template b-b="');
        this.code(anchor.scope);
        this.html(
          `:${anchor.index}" b-listen="${node.target}" b-on="${events.join(' ')}"></template>`,
        );
        return;
      }
      default:
        if (this.options.mode === 'server' && DATA_SHAPED.has(node.kind)) {
          // The markup after the block keeps its IDs, whatever the block rendered.
          this.line('$$ctx.enter();');
          this.emitBlock(node, scope);
          this.line('$$ctx.leave();');
        } else {
          this.emitBlock(node, scope);
        }
    }
  }

  /**
   * The `b-on` entry of `value=$bind(name)` or `checked=$bind(name)` on an
   * element: `input=$bind#<hops>.<slot>`, where `hops` counts the parents
   * from the scope of the element to the scope of the name. The core writes
   * the slot from the element without loading any code of the component.
   */
  private bindEntry(
    node: ElementNode,
    attribute: ValueAttribute,
    scope: Scope,
  ): string | undefined {
    let value: oxc.Node = attribute.value.ast;
    while (value.type === 'ParenthesizedExpression') {
      value = value.expression;
    }
    let binding: (typeof this.plan.graph.model.bindings)[number] | undefined;
    for (const item of this.plan.graph.model.bindings) {
      if (item.call === value) {
        binding = item;
        break;
      }
    }
    if (!binding) {
      return undefined;
    }
    const setter = binding.setter && this.plan.symbols.get(binding.setter);
    const path = scopePath(
      this.plan,
      '$$s',
      instanceScope(this.plan, scope),
      instanceScope(this.plan, binding.declaration.scope),
    );
    const hops = path.split('.p').length - 1;
    let type: { value: string | true } | undefined;
    for (const item of node.attributes) {
      if (item.kind === 'static' && item.name === 'type') {
        type = item;
        break;
      }
    }
    const box = type && typeof type.value === 'string' && /^(checkbox|radio)$/i.test(type.value);
    // A box and a select change at once. A text field writes as the user types.
    const event =
      attribute.name === 'checked' || box || node.tag.toLowerCase() === 'select'
        ? 'change'
        : 'input';
    // `$bind(name, fn)` calls the setter with the value of the element.
    if (setter) {
      return `${event}=$set:${this.plan.id}#${setter}`;
    }
    return `${event}=$bind#${hops}.${slotIndex(this.plan, binding.declaration)}`;
  }

  private eventEntry({ event, handler }: EventAttribute): string {
    const site = this.sitesByNode.get(handler.ast)!;
    // The modifiers of the wrappers of `brumate/events`.
    const all = [...new Set(site.modifiers ?? [])];
    return `${[event, ...all].join(':')}=${this.plan.id}#${this.plan.symbols.get(site)}`;
  }

  private emitRef(
    target: string,
    attribute: object,
    anchor: { scope: string; index: number },
    when?: string,
  ): void {
    const declaration = this.refTargets.get(attribute);
    const element = `${this.helper('element')}(${anchor.scope}, ${anchor.index})`;
    const outer = this.options.outer;
    const guard = when ? `if (${when}) ` : '';
    if (declaration && outer && !this.isInside(declaration.scope)) {
      // The signal belongs to a scope outside this render, so it is written after the element is in the page.
      const path = scopePath(this.plan, outer.baseVar, outer.base, declaration.scope);
      this.line(
        `${this.helper('after')}.push(() => { ${guard}$$b.set(${path}, ${slotIndex(this.plan, declaration)}, ${element}); });`,
      );
    } else {
      this.line(`${guard}${target} = ${element};`);
    }
  }

  /**
   * What `ref` passes a component, as `$bind(name)` does: the value of the name with its slot, so
   * the writes of the component reach it.
   */
  private getBinding(declaration: Declaration): string {
    const outer = this.options.outer;
    const slot = slotIndex(this.plan, declaration);
    if (outer && !this.isInside(declaration.scope)) {
      const path = scopePath(this.plan, outer.baseVar, outer.base, declaration.scope);
      return `$$b.binding($$b.get(${path}, ${slot}), ${path}, ${slot})`;
    }
    const scope = this.scopeVar(instanceScope(this.plan, declaration.scope));
    return `$$b.binding(${declaration.name}, ${scope}, ${slot})`;
  }

  /**
   * The style attribute of a top-level element, with the style variables of
   * the component and of the block styles around it, so the elements inside
   * inherit them. An element with spreads gets them after its attributes
   * merge, so it returns them as code, and the style of a spread does not
   * take the place of the variables.
   */
  private emitVariables(node: ElementNode, scope: Scope): string | undefined {
    const values = this.variableValues(scope);
    if (values === undefined) {
      return undefined;
    }
    if (hasSpread(node.attributes)) {
      this.emitLiveStyles(scope);
      return values;
    }
    const own = findStyleAttribute(node.attributes);
    let existing = 'undefined';
    if (own?.kind === 'static') {
      existing = own.value === true ? 'undefined' : JSON.stringify(own.value);
    } else if (own?.kind === 'value') {
      existing = this.expression(own.value);
    }
    this.code(`$$b.attribute("style", $$b.vars(${values}, ${existing}))`);
    this.emitLiveStyles(scope);
    return values;
  }

  /**
   * The styles that reach the elements written in a scope: those of its body and of the bodies
   * around it. A scope of no body is the file's.
   */
  private blockStyles(scope: Scope): BodyStyles | undefined {
    return this.plan.styles.bodies.get(scope.body ?? fileBody(this.file));
  }

  /**
   * The style variables of the element that renders now and their values, as an object in code, or
   * undefined for none. A top-level element of a body has those of the styles that it is at the
   * top level of.
   */
  private variableValues(scope: Scope): string | undefined {
    const values: string[] = [];
    if (this.nesting === this.bodyBase) {
      for (const block of this.blockStyles(scope)?.variables ?? []) {
        for (const variable of block.variables) {
          values.push(
            `${JSON.stringify(variable.name)}: ${variableValue(variable, this.expression(variable.expression))}`,
          );
        }
      }
    }
    return values.length > 0 ? `{ ${values.join(', ')} }` : undefined;
  }

  /**
   * The names of the scope attributes of an element: those of the styles of its body and of the
   * bodies around it. In a build, an attribute is left out when no selector of its style could
   * match the element. In development, every element gets it, so a change to the styles applies
   * without rendering the page again.
   */
  private scopeAttributes(
    scope: Scope,
    tag: string | undefined,
    classes: string[] | undefined,
  ): string[] {
    const names: string[] = [];
    for (const block of this.blockStyles(scope)?.attributes ?? []) {
      if (!this.plan.hideNames || needsScope(block.targets, tag, classes)) {
        names.push(block.attribute);
      }
    }
    return names;
  }

  /**
   * The scopes whose style variables the element that renders now carries and that change on the
   * client, as code: the IDs of the instances, or undefined for none. A top-level element of a
   * body carries the live styles that it is at the top level of.
   */
  private liveVariableScopes(scope: Scope): string | undefined {
    const ids: string[] = [];
    if (this.nesting === this.bodyBase) {
      for (const block of this.blockStyles(scope)?.variables ?? []) {
        if (this.plan.liveBlocks.has(block.body)) {
          const owner = this.plan.bodyScopes.get(block.body) ?? this.plan.graph.model.component;
          const name = this.scopeVar(instanceScope(this.plan, owner));
          // Inside the render function of the scope, its variable is the ID. Outside it, such as
          // in an element the browser renders apart, the variable is the object of the instance.
          ids.push(this.isInside(owner) ? name : `${name}.id`);
        }
      }
    }
    if (ids.length === 0) {
      return undefined;
    }
    // Several IDs make one value, such as `3 5`.
    return ids.length === 1 ? ids[0]! : `[${ids.join(', ')}].join(" ")`;
  }

  private emitLiveStyles(scope: Scope): void {
    // Marks the element, so changes to the variables of the component and of blocks reach it.
    const ids = this.liveVariableScopes(scope);
    if (ids !== undefined) {
      this.html(' b-v="');
      this.code(ids);
      this.html('"');
    }
  }

  /**
   * Returns the code for `action={fn}` on a form, or `formaction={fn}` on a
   * button, when `fn` is a server function. The form then posts to the
   * server function without client code. Returns undefined otherwise.
   */
  private formAction(
    node: ElementNode,
    name: string,
    value: Expression,
    scope: Scope,
  ): string | undefined {
    const method = FORM_METHODS.get(name);
    if (!method || value.ast.type !== 'Identifier') {
      return undefined;
    }
    const declaration = lookup(scope, value.ast.name);
    // A server function of the component, or one that it imports from a `'use server'` file.
    if (declaration?.kind !== 'server-function' && declaration?.serverImport === undefined) {
      return undefined;
    }
    const ref = JSON.stringify(
      declaration.serverImport ?? serverFunctionId(this.plan, declaration.name),
    );
    // The form posts, unless the element sets its own method.
    let hasMethod = false;
    for (const attribute of node.attributes) {
      if ('name' in attribute && attribute.name === method) {
        hasMethod = true;
        break;
      }
    }
    const methodArgument = hasMethod ? '' : `, ${JSON.stringify(method)}`;
    // A form whose result a `$action` reads posts to its page, and the result is written into that slot.
    const result = name === 'action' ? this.actionSlot(declaration) : undefined;
    const resultArgument = result ? `${hasMethod ? ', undefined' : ''}, ${result}` : '';
    return this.options.mode === 'server'
      ? `$$b.action($$ctx, ${JSON.stringify(name)}, ${ref}${methodArgument}${resultArgument})`
      : `$$b.action(${JSON.stringify(name)}, ${ref}${methodArgument}${resultArgument})`;
  }

  /** The `scope:slot` of the `$action` that reads the result of a server function, as code. */
  private actionSlot(fn: Declaration): string | undefined {
    let declaration: Declaration | undefined;
    for (const item of this.plan.graph.model.declarations) {
      if (item.kind === 'action' && item.action === fn.name) {
        declaration = item;
        break;
      }
    }
    const slot = declaration ? slotIndex(this.plan, declaration) : -1;
    if (!declaration || slot === -1) {
      return undefined;
    }
    return `\`\${${this.scopeVar(instanceScope(this.plan, declaration.scope))}}:${slot}\``;
  }

  /**
   * `viewTransition` and `viewTransitionName` on an element are written as `b-vt` and `b-vtn`,
   * which the runtime turns into `view-transition-*` styles while a transition runs. On a
   * component or a dynamic tag they stay props, which a spread onto an element renders as `b-vt`
   * and `b-vtn` in the runtime (`spread` of html.ts). Both set the feature. A spread of data that
   * the file does not write, such as `{...fromServer}`, does not, so the file that writes the
   * name on a component or an element must be in the app.
   */
  private viewTransitionAttributes(attributes: Attribute[], rename = false): Attribute[] {
    let result = attributes;
    for (let index = 0; index < attributes.length; index++) {
      const attribute = attributes[index]!;
      if (attribute.kind !== 'static' && attribute.kind !== 'value') {
        continue;
      }
      let name: string | undefined;
      if (attribute.name === 'viewTransition') {
        name = 'b-vt';
      } else if (attribute.name === 'viewTransitionName') {
        name = 'b-vtn';
      }
      if (name === undefined) {
        continue;
      }
      this.plan.viewTransitions = true;
      if (!rename) {
        continue;
      }
      if (result === attributes) {
        result = [...attributes];
      }
      result[index] = { ...attribute, name } as Attribute;
    }
    return result;
  }

  private emitElement(node: ElementNode, scope: Scope): void {
    // A script of markup is a `<script>` only where HTML runs it as it is, in the `#head` of
    // the server without a trigger. Elsewhere it is a `<template b-script>` that the loader
    // starts, with the attributes of the script on the template, and its code in an inert script.
    const script = node.script;
    if (script) {
      this.plan.scripts = true;
    }
    const plain =
      script !== undefined &&
      script.head &&
      script.trigger === undefined &&
      this.options.mode === 'server';
    const tag = script && !plain ? 'template' : node.tag;
    const attributes = this.viewTransitionAttributes(
      script
        ? node.attributes.filter(
            (attribute) =>
              attribute.kind !== 'static' ||
              (attribute.name !== 'trigger' && attribute.name !== 'inline'),
          )
        : node.attributes,
      true,
    );
    // A `<title>` in `#head` sets the title of the page. The core sets it from the last one in
    // the page, so a block that renders one decides the title. The plan reports the others.
    const pageTitle = node.tag === 'title' && this.headBlocks > 0;
    if (pageTitle && this.options.mode === 'server') {
      this.line(`${this.helper('title')}(${this.titleText(node)}, true);`);
    }
    // A spread can pass on handlers, such as the `onClick` of `...rest`, on the server and in
    // markup that the browser renders.
    let spreadHandlers: string | undefined;
    if (hasSpread(attributes)) {
      spreadHandlers = this.unique('on');
      this.line(`const ${spreadHandlers}: string[] = [];`);
    }
    this.html(`<${tag}`);
    for (const name of script
      ? []
      : this.scopeAttributes(scope, node.tag, staticClasses(attributes))) {
      this.html(` ${name}`);
    }
    const anchor = this.anchor(scope, node);
    // With a spread, the element writes its own `b-b` before it. `spread` in html.ts still writes
    // the inherited `b-b` on purpose, for a component with no anchor of its own. The parser keeps
    // the first, so the element's own wins.
    if (anchor && spreadHandlers) {
      this.html(' b-b="');
      this.code(anchor.scope);
      this.html(`:${anchor.index}"`);
    }
    const variables = this.emitVariables(node, scope);
    const events: string[] = [];
    // With spreads, the attributes are one object in their order, so a name is written once:
    // a later value wins, and classes add up.
    const merged = hasSpread(attributes) ? ([] as string[]) : undefined;
    // A spread that changes in the browser names the attributes that it wrote, so its first
    // update there removes only those, and keeps attributes that other code set.
    let liveSpread = false;
    for (const attribute of attributes) {
      const site =
        attribute.kind === 'spread' ? this.sitesByNode.get(attribute.value.ast) : undefined;
      if (site !== undefined && this.plan.clientSites.has(site)) {
        liveSpread = true;
        break;
      }
    }
    function spreadArguments(handlers: string | undefined): string {
      if (liveSpread) {
        return `, ${handlers ?? 'undefined'}, true`;
      }
      return handlers ? `, ${handlers}` : '';
    }
    for (const attribute of attributes) {
      if (
        variables &&
        !merged &&
        (attribute.kind === 'static' || attribute.kind === 'value') &&
        attribute.name === 'style'
      ) {
        continue;
      }
      if (merged && this.mergedAttribute(node, attribute, scope, merged)) {
        continue;
      }
      switch (attribute.kind) {
        case 'static':
          this.html(
            attribute.value === true
              ? ` ${attribute.name}`
              : ` ${attribute.name}="${attribute.value}"`,
          );
          break;
        case 'value': {
          const action = this.formAction(node, attribute.name, attribute.value, scope);
          if (action) {
            this.code(action);
            break;
          }
          const classes =
            attribute.name === 'class'
              ? literalClasses(attribute.value.ast, (start, end) => this.patch.slice(start, end))
              : undefined;
          if (classes) {
            this.emitClasses(classes);
            break;
          }
          // The server waits for a promise, so the element is sent with its final attributes. A
          // string or a number is no promise.
          const call = `$$b.attribute(${JSON.stringify(attribute.name)}, ${this.pended(this.expression(attribute.value), attribute.value, scope)})`;
          this.code(
            isPrimitive(attribute.value.ast) ? call : this.ready(call),
            this.settledMemos([attribute.value], scope, !this.promiseScope(attribute.value, scope)),
            this.promiseScope(attribute.value, scope),
          );
          // `value=$bind(name)` writes the name back as the element changes, before the element's
          // own handlers run.
          const bound = this.bindEntry(node, attribute, scope);
          if (bound) {
            events.unshift(bound);
          }
          break;
        }
        case 'spread':
          this.code(
            this.ready(
              `$$b.spread(${this.expression(attribute.value)}${spreadArguments(spreadHandlers)})`,
            ),
            undefined,
            this.promiseScope(attribute.value, scope),
          );
          break;
        case 'computed':
          this.code(
            this.ready(
              `$$b.attribute(${this.expression(attribute.name)}, ${attribute.value === true ? 'true' : this.expression(attribute.value)})`,
            ),
          );
          break;
        case 'event':
          events.push(this.eventEntry(attribute));
          break;
        case 'ref':
          if (anchor) {
            this.emitRef(attribute.target, attribute, anchor);
          }
          break;
      }
    }
    if (merged) {
      // A `ref` that a rest prop holds is a binding of the parent's signal. The element goes to it.
      const forwards = anchor !== undefined && this.spreadsRest(attributes);
      const mergedCall = `$$b.mergeAttributes([${merged.join(', ')}]${variables ? `, ${variables}` : ''})`;
      // A promise among the values is written once it settles.
      let promise: string | undefined;
      for (const attribute of attributes) {
        if (attribute.kind === 'value' || attribute.kind === 'spread') {
          promise ??= this.promiseScope(attribute.value, scope);
        }
      }
      this.code(
        this.ready(
          `$$b.spread(${forwards ? `${this.helper('restRef')}(${mergedCall}, ${anchor.scope}, ${anchor.index})` : mergedCall}${spreadArguments(spreadHandlers)})`,
        ),
        undefined,
        promise,
      );
    }
    // With a spread, the own `b-b` is already written, before it.
    if (anchor && !spreadHandlers) {
      this.html(' b-b="');
      this.code(anchor.scope);
      this.html(`:${anchor.index}"`);
    }
    // An element that forwards a `ref` prop tells the loader which signal of the caller it is, so a
    // `$client` of the caller can wait for it.
    const forwarded = this.forwardedRef(node);
    if (forwarded) {
      this.code(forwarded);
    }
    if (pageTitle) {
      this.html(' b-t');
    }
    if (spreadHandlers) {
      // One `b-on` for the handlers of the element and those that its spreads pass on.
      this.code(`$$b.onAttribute(${spreadHandlers}, ${JSON.stringify(events.join(' '))})`);
    } else if (events.length > 0) {
      this.html(` b-on="${events.join(' ')}"`);
    }
    if (script) {
      if (!plain) {
        this.html(` b-script="${script.trigger ?? 'load'}"`);
      }
      // The browser runs the script under the nonce of the page, so the server writes it.
      if (this.options.mode === 'server') {
        this.code(`$$b.attribute('nonce', $$ctx.nonce)`);
      }
      this.html('>');
      if (script.inline) {
        const [text] = node.children;
        const code = text?.kind === 'text' ? text.value : '';
        this.html(plain ? code : `<script>${code}</script>`);
      }
      this.html(`</${tag}>`);
      return;
    }
    this.html('>');
    if (VOID_ELEMENTS.has(node.tag)) {
      return;
    }
    this.nesting++;
    this.elements.push(node.tag.toLowerCase());
    this.emitNodes(node.children, scope);
    this.elements.pop();
    this.nesting--;
    this.html(`</${node.tag}>`);
  }

  /** True when no `ref` is written, and a spread reads the props of the component. */
  private spreadsRest(attributes: Attribute[]): boolean {
    let spreadsProps = false;
    for (const attribute of attributes) {
      if (attribute.kind === 'ref') {
        return false;
      }
      if (attribute.kind === 'spread' && readsProps(this.sitesByNode.get(attribute.value.ast))) {
        spreadsProps = true;
      }
    }
    return spreadsProps;
  }

  /**
   * Adds an attribute of an element with spreads to `parts`, the objects
   * that its spread merges. Returns false for an attribute that stays apart,
   * such as a handler or a `ref`.
   */
  private mergedAttribute(
    node: ElementNode,
    attribute: Attribute,
    scope: Scope,
    parts: string[],
  ): boolean {
    switch (attribute.kind) {
      case 'static':
        parts.push(
          // An attribute without a value is empty, as HTML reads it, so `aria-hidden` stays empty.
          `{ ${JSON.stringify(attribute.name)}: ${attribute.value === true ? "''" : JSON.stringify(decodeAttribute(attribute.value))} }`,
        );
        return true;
      case 'value':
        if (this.formAction(node, attribute.name, attribute.value, scope)) {
          return false;
        }
        parts.push(`{ ${JSON.stringify(attribute.name)}: ${this.expression(attribute.value)} }`);
        return true;
      case 'computed':
        parts.push(
          `{ [${this.expression(attribute.name)}]: ${attribute.value === true ? 'true' : this.expression(attribute.value)} }`,
        );
        return true;
      case 'spread':
        parts.push(this.expression(attribute.value));
        return true;
      default:
        return false;
    }
  }

  /**
   * The text of a `<title>`, as code: its one insert, or its text and the
   * inserts in it joined, such as `Items ({count})`.
   */
  private titleText(node: ElementNode): string {
    const [only] = node.children;
    if (only?.kind === 'insert' && node.children.length === 1) {
      return this.expression(only.expression);
    }
    const parts: string[] = [];
    for (const child of node.children) {
      if (child.kind === 'insert') {
        parts.push(`(${this.expression(child.expression)} ?? '')`);
      } else if (child.kind === 'text') {
        parts.push(JSON.stringify(decodeText(cleanText(child.value))));
      }
    }
    return parts.length === 0 ? '""' : parts.join(' + ');
  }

  /**
   * Renders a literal `class` value as the runtime renders it, without
   * building the value. A class with a condition is added when the condition
   * is truthy. No class leaves the attribute out.
   */
  private emitClasses(classes: ClassPart[]): void {
    const [first, ...rest] = classes;
    if (!first) {
      return;
    }
    function piece(part: ClassPart): string {
      const text = JSON.stringify(` ${escapeClass(part.name)}`);
      return part.condition === undefined ? text : `((${part.condition}) ? ${text} : "")`;
    }
    if (first.condition === undefined) {
      this.html(` class="${escapeClass(first.name)}`);
      for (const part of rest) {
        if (part.condition === undefined) {
          this.html(` ${escapeClass(part.name)}`);
        } else {
          this.code(piece(part));
        }
      }
      this.html('"');
    } else if (rest.length === 0) {
      const text = JSON.stringify(` class="${escapeClass(first.name)}"`);
      this.code(`((${first.condition}) ? ${text} : "")`);
    } else {
      const pieces: string[] = [];
      for (const part of classes) {
        pieces.push(piece(part));
      }
      this.code(`$$b.classAttribute(${pieces.join(' + ')})`);
    }
  }

  /** Renders the children of a component or a dynamic tag, for their export in the browser. */
  emitChildrenBody(node: ComponentNode | DynamicTagNode, scope: Scope): void {
    this.atTopLevel(() => this.emitNodes(node.children, scope));
  }

  /**
   * Runs a callback for markup that renders outside this component's elements, such as children.
   * `place` is the place of its top level, as code. See `topPlace`.
   */
  private atTopLevel(callback: () => void, place = '$$place'): void {
    const nesting = this.nesting;
    const base = this.bodyBase;
    const top = this.topPlace;
    // The elements around markup that renders elsewhere are not these.
    const elements = this.elements.splice(0);
    this.nesting = 0;
    this.bodyBase = 0;
    this.topPlace = place;
    callback();
    this.nesting = nesting;
    this.bodyBase = base;
    this.topPlace = top;
    this.elements.push(...elements);
  }

  /**
   * Brings the variables that the children read up to date, for a render after the first one. A
   * value with no slot never changes, so its variable has it.
   */
  private refresh(node: ComponentNode | DynamicTagNode): void {
    for (const declaration of this.plan.childrenRenders.get(node)!.fresh) {
      const owner = instanceScope(this.plan, declaration.scope);
      // Code outside the render module declares only what it reads itself.
      if (!this.isInside(owner) && !this.declaresOuter(declaration, node)) {
        continue;
      }
      const slot = slotIndex(this.plan, declaration);
      const { name } = declaration;
      this.line(`${name} = $$b.latest(${this.scopeVar(owner)}, ${slot}, ${name});`);
    }
  }

  /** Renders children into a variable, for a component or a dynamic tag. */
  private emitChildren(node: ComponentNode | DynamicTagNode, scope: Scope): string | undefined {
    const nodes = node.children;
    if (nodes.length === 0) {
      return undefined;
    }
    const name = this.unique('children');
    if (this.options.mode === 'server') {
      // The children render where the component inserts them, so they read its contexts. The
      // browser renders them with their own export each time the component inserts them again.
      const render = this.plan.childrenRenders.get(node);
      const ref = render ? `, ${JSON.stringify(`${this.plan.id}#${render.symbol}`)}` : '';
      this.line(
        `const ${name} = $$b.children(${this.scopeVar(instanceScope(this.plan, scope))}, async ($$ctx, $$at, $$place) => {`,
      );
      this.line(`let $$html = '';`);
      this.atTopLevel(() => this.emitNodes(nodes, scope));
      this.flush();
      this.line('return $$html;');
      this.close(`}${ref});`);
      return name;
    }
    this.line(
      `const ${name} = $$b.children(${this.scopeVar(instanceScope(this.plan, scope))}, () => {`,
    );
    const fn = this.currentFn;
    this.line(`let $$html = '';`);
    this.refresh(node);
    this.atTopLevel(() => this.emitNodes(nodes, scope));
    this.flush();
    // Children whose markup can clone give the clone, which the insert puts in place.
    const cloned =
      this.options.hoist !== undefined && cloneLines(this, this.options.hoist, fn, node);
    this.line(this.returnLine(fn, cloned));
    this.close('});');
    return name;
  }

  /**
   * The attributes of a dynamic tag. With a spread, they merge as the attributes of an element
   * do: a later one wins, and a `class` adds to the others, so a part that takes `as` keeps its
   * own class and the caller's.
   */
  private dynamicProps(
    attributes: Attribute[],
    scope: Scope,
    extra: string[],
    names?: { scope: string; index: number; tag: string },
  ): string {
    if (!hasSpread(attributes)) {
      return this.props(attributes, scope, extra);
    }
    const parts: string[] = [];
    let seenLive = false;
    let run: Attribute[] = [];
    const flush = (): void => {
      if (run.length > 0) {
        parts.push(this.props(run, scope));
        run = [];
      }
    };
    for (const attribute of attributes) {
      if (attribute.kind === 'spread') {
        flush();
        const value = this.expression(attribute.value);
        const site = this.sitesByNode.get(attribute.value.ast);
        if (names && site && this.liveSites.has(site)) {
          seenLive = true;
          // The update of a spread passes only the spread, so the own props are not its names.
          const own: string[] = [];
          for (const item of attributes) {
            if (item.kind === 'static' || item.kind === 'value' || item.kind === 'event') {
              own.push(item.name);
            }
          }
          parts.push(
            `${this.helper('spreadNames')}(${names.scope}, ${names.index}, ${value}, ${JSON.stringify(own)}, ${names.tag})`,
          );
        } else if (names && seenLive) {
          parts.push(
            `${this.helper('spreadFixed')}(${names.scope}, ${names.index}, ${value}, ${names.tag})`,
          );
        } else {
          parts.push(value);
        }
      } else {
        run.push(attribute);
      }
    }
    flush();
    if (extra.length > 0) {
      parts.push(`{ ${extra.join(', ')} }`);
    }
    return `$$b.mergeAttributes([${parts.join(', ')}])`;
  }

  private props(
    attributes: Attribute[],
    scope: Scope,
    extra: string[] = [],
    anchor?: { scope: string; index: number },
  ): string {
    const entries: string[] = [];
    let seenLive = false;
    for (const [position, attribute] of attributes.entries()) {
      switch (attribute.kind) {
        case 'static':
          entries.push(
            `${JSON.stringify(attribute.name)}: ${attribute.value === true ? 'true' : JSON.stringify(attribute.value)}`,
          );
          break;
        case 'value':
          entries.push(
            `${JSON.stringify(attribute.name)}: ${this.propValue(attribute.value, scope)}`,
          );
          break;
        case 'event':
          entries.push(
            `${JSON.stringify(attribute.name)}: ${this.propValue(attribute.handler, scope)}`,
          );
          break;
        case 'spread': {
          const value = this.expression(attribute.value);
          const site = this.sitesByNode.get(attribute.value.ast);
          // A spread that changes in the browser tells the page which names the server wrote, so
          // its first update there can drop one.
          if (anchor && this.options.mode === 'server' && site && this.liveSites.has(site)) {
            seenLive = true;
            // The props after the spread win over it.
            const after: string[] = [];
            for (const item of attributes.slice(position + 1)) {
              if (item.kind === 'static' || item.kind === 'value' || item.kind === 'event') {
                after.push(item.name);
              }
            }
            entries.push(
              `...${this.helper('spreadNames')}(${anchor.scope}, ${anchor.index}, ${value}, ${JSON.stringify(after)})`,
            );
          } else if (anchor && seenLive && this.options.mode === 'server') {
            // A spread that never changes in the browser wins over the names before it.
            entries.push(
              `...${this.helper('spreadFixed')}(${anchor.scope}, ${anchor.index}, ${value})`,
            );
          } else {
            entries.push(`...${value}`);
          }
          break;
        }
        case 'computed':
          entries.push(
            `[${this.expression(attribute.name)}]: ${attribute.value === true ? 'true' : this.expression(attribute.value)}`,
          );
          break;
        default:
          break;
      }
    }
    return `{ ${[...entries, ...extra].join(', ')} }`;
  }

  /**
   * A provided value. Its functions are marked, as function props are, so
   * they serialize as references that the browser can call.
   */
  private providedValue(value: oxc.Node, scope: Scope): string {
    const instance = this.scopeVar(instanceScope(this.plan, scope));
    const mark = (part: oxc.Node, method = false): string | undefined => {
      // `$toStore(value)`: a store that the page state sends with its scope and site, and the
      // slot of a signal, which its `set` writes.
      if (
        part.type === 'CallExpression' &&
        part.callee.type === 'Identifier' &&
        part.callee.name === '$toStore' &&
        part.arguments[0]
      ) {
        const argument = part.arguments[0];
        const store = this.sitesByNode.get(argument);
        const declaration =
          argument.type === 'Identifier' ? lookup(scope, argument.name) : undefined;
        const slot = declaration?.kind === 'signal' ? `, ${slotIndex(this.plan, declaration)}` : '';
        return `${this.helper('toStore')}(${this.source(argument)}, ${instance}, ${store?.id ?? -1}${slot})`;
      }
      const site = this.sitesByNode.get(part);
      const symbol = site?.kind === 'prop' ? this.plan.symbols.get(site) : undefined;
      // A method, such as `toggle() {}`, is a function expression without the keyword.
      const code = `${method ? 'function ' : ''}${this.source(part)}`;
      return symbol
        ? `${this.helper('fn')}(${code}, ${JSON.stringify(`${this.plan.id}#${symbol}`)}, ${instance})`
        : undefined;
    };
    // The functions can be the values of keys of objects, or items of lists, inside the value too.
    const visit = (node: oxc.Node): string => {
      if (node.type === 'ArrayExpression') {
        let code = '';
        let position = node.start;
        for (const element of node.elements) {
          if (!element || element.type === 'SpreadElement') {
            continue;
          }
          const marked = nested(element) ? visit(element) : mark(element);
          if (!marked) {
            continue;
          }
          code += this.patch.slice(position, element.start) + marked;
          position = element.end;
        }
        return code + this.patch.slice(position, node.end);
      }
      if (node.type !== 'ObjectExpression') {
        return mark(node) ?? this.source(node);
      }
      let code = '';
      let position = node.start;
      for (const property of node.properties) {
        if (property.type !== 'Property' || property.computed) {
          continue;
        }
        const marked = nested(property.value)
          ? visit(property.value)
          : mark(property.value, property.method);
        if (!marked) {
          continue;
        }
        code += this.patch.slice(position, property.start);
        const key = this.patch.slice(property.key.start, property.key.end);
        code += `${key}: ${marked}`;
        position = property.end;
      }
      return code + this.patch.slice(position, node.end);
    };
    return visit(value);
  }

  /** A prop value. A client function is marked so it serializes as a reference. */
  private propValue(expression: Expression, scope: Scope): string {
    const code = this.expression(expression);
    const site = this.sitesByNode.get(expression.ast);
    const symbol = site && this.plan.symbols.get(site);
    if (symbol) {
      const instance = this.scopeVar(instanceScope(this.plan, scope));
      // A function of a module is one object for every render, so the server binds a copy, which
      // holds the reference of this prop.
      const copy =
        this.options.mode === 'server' && isImported(expression.ast, scope) ? ', []' : '';
      return `${this.helper('fn')}(${code}, ${JSON.stringify(`${this.plan.id}#${symbol}`)}, ${instance}${copy})`;
    }
    return code;
  }

  private emitComponent(node: ComponentNode, scope: Scope): void {
    this.viewTransitionAttributes(node.attributes);
    const childrenName = this.emitChildren(node, scope);
    const anchor = this.anchor(scope, node);
    const props = this.props(
      node.attributes,
      scope,
      childrenName ? [`children: ${childrenName}`] : [],
      anchor,
    );
    // The rendering scope becomes the owner of the child, so the child finds the contexts above it.
    const owner = this.scopeVar(instanceScope(this.plan, scope));
    // The anchor, where the component is in a `<p>`, and the place of its root, as far as given.
    const args = [anchor ? String(anchor.index) : 'undefined', 'undefined', 'undefined'];
    let given = anchor ? 1 : 0;
    if (this.inParagraph.has(node)) {
      // Where the component is, so the server can name it when its element closes the `<p>`.
      const before = this.file.source.slice(0, node.start).split('\n');
      const at = `${this.file.filename}:${before.length}:${before.at(-1)!.length + 1}`;
      args[1] = JSON.stringify(`<${node.name}> in ${at}`);
      given = 2;
    }
    // The root of the child renders at this place. See `place`.
    const place = this.place();
    if (place !== '0') {
      args[2] = place;
      given = 3;
    }
    let link = '';
    for (const arg of args.slice(0, given)) {
      link += `, ${arg}`;
    }
    // The values of the props, without the handlers and functions, which the child can call
    // later, so the child does not wait for the memos that only they read.
    const values: Expression[] = [];
    for (const attribute of node.attributes) {
      const type = attribute.kind === 'value' ? attribute.value.ast.type : '';
      if (type === 'ArrowFunctionExpression' || type === 'FunctionExpression') {
        continue;
      }
      if (attribute.kind === 'value' || attribute.kind === 'spread') {
        values.push(attribute.value);
      } else if (attribute.kind === 'computed') {
        values.push(attribute.name);
        if (attribute.value !== true) {
          values.push(attribute.value);
        }
      }
    }
    this.code(
      `${this.wait}$$b.component(${node.name}, ${props}, ${this.ctxArgument}, ${owner}${link})`,
      this.settledMemos(values, scope),
    );
  }

  private emitDynamic(node: DynamicTagNode, scope: Scope): void {
    this.viewTransitionAttributes(node.attributes);
    const childrenName = this.emitChildren(node, scope);
    const extra: string[] = [];
    for (const name of this.scopeAttributes(scope, undefined, staticClasses(node.attributes))) {
      extra.push(`${JSON.stringify(name)}: $$b.internal(true)`);
    }
    const anchor = this.anchor(scope, node);
    if (anchor) {
      extra.push(`"b-b": $$b.internal(\`\${${anchor.scope}}:${anchor.index}\`)`);
    }
    const events: string[] = [];
    for (const attribute of node.attributes) {
      if (attribute.kind === 'event') {
        events.push(this.eventEntry(attribute));
      }
    }
    if (events.length > 0) {
      // The entries name the scope of the handlers, for a component that renders the element.
      const owner = instanceScope(this.plan, scope);
      const id = this.isInside(owner) ? this.scopeVar(owner) : `${this.scopeVar(owner)}.id`;
      const entries: string[] = [];
      for (const event of events) {
        entries.push(`${JSON.stringify(`${event}@`)} + ${id}`);
      }
      extra.push(`"b-on": $$b.internal(${entries.join(' + " " + ')})`);
    }
    let attributes: Attribute[] = [];
    for (const attribute of node.attributes) {
      if (attribute.kind !== 'event') {
        attributes.push(attribute);
      }
    }
    const variableCode = this.variableValues(scope);
    // With a spread, the style variables go on after the attributes merge, so the style of the
    // spread does not take their place.
    let spreadVariables: string | undefined;
    const liveScopes = this.liveVariableScopes(scope);
    if (liveScopes !== undefined) {
      extra.push(`"b-v": $$b.internal(${liveScopes})`);
    }
    if (variableCode !== undefined && hasSpread(attributes)) {
      spreadVariables = variableCode;
    } else if (variableCode !== undefined) {
      // A top-level dynamic tag sets the style variables, as a top-level element does.
      const own = findStyleAttribute(attributes);
      let existing = 'undefined';
      if (own?.kind === 'static') {
        existing = own.value === true ? 'undefined' : JSON.stringify(own.value);
      } else if (own?.kind === 'value') {
        existing = this.expression(own.value);
      }
      const rest: Attribute[] = [];
      for (const attribute of attributes) {
        if (attribute !== own) {
          rest.push(attribute);
        }
      }
      attributes = rest;
      extra.push(`"style": $$b.vars(${variableCode}, ${existing})`);
    }
    // A tag that names a component gets the binding of `ref` as its `ref` prop, and writes the
    // element itself. A tag that names an element writes the element here.
    const refs: (Attribute & { kind: 'ref' })[] = [];
    for (const attribute of node.attributes) {
      if (attribute.kind === 'ref') {
        refs.push(attribute);
      }
    }
    const tag = this.expression(node.tag);
    let tagName = tag;
    let binding = '';
    const forwards = anchor !== undefined && this.spreadsRest(node.attributes);
    // A spread that changes in the browser can drop a name, which a tag that names a component
    // takes as a prop, so the page names the props that the server wrote.
    let liveSpread = false;
    // A tag that changes renders again with its props, so its spreads need no names.
    let tagLive = false;
    for (const site of this.liveSites) {
      if (site.kind === 'tag' && site.owner === node) {
        tagLive = true;
        break;
      }
    }
    if (this.options.mode === 'server' && anchor && !tagLive) {
      for (const attribute of node.attributes) {
        const site =
          attribute.kind === 'spread' ? this.sitesByNode.get(attribute.value.ast) : undefined;
        if (site && this.liveSites.has(site)) {
          liveSpread = true;
          break;
        }
      }
    }
    if ((refs.length > 0 || forwards || liveSpread) && anchor) {
      // A plain name is read again where the element is written. The code of another tag
      // is read once, which keeps a block from cloning, so only such tags pay for it.
      if (!/^\([^\s()+\-*/?:,;'"`[\]{}!&|<>=]+\)$/.test(tag)) {
        tagName = this.unique('tag');
        this.line(`const ${tagName} = ${tag};`);
      }
      const declaration = this.refTargets.get(refs.at(-1)!);
      if (declaration) {
        binding = `, ${this.getBinding(declaration)}`;
      }
    }
    let props = spreadVariables
      ? `$$b.mergeAttributes([${this.dynamicProps(attributes, scope, extra, liveSpread && anchor ? { ...anchor, tag: tagName } : undefined)}], ${spreadVariables})`
      : this.dynamicProps(
          attributes,
          scope,
          extra,
          liveSpread && anchor ? { ...anchor, tag: tagName } : undefined,
        );
    if (forwards && anchor) {
      // A `ref` in the rest props goes to the element, when the tag names one. A component
      // gets it as a prop and forwards it.
      props = `${this.helper('restRef')}(${props}, ${anchor.scope}, ${anchor.index}, ${tagName})`;
    }
    this.code(
      this.ready(
        `$$b.dynamic(${tagName}, ${props}, ${childrenName ?? 'undefined'}, ${this.ctxArgument}, ${this.scopeVar(instanceScope(this.plan, scope))}${binding})`,
      ),
    );
    // `ref` gets the element that the tag renders, when it names an element.
    for (const attribute of refs) {
      if (anchor) {
        this.emitRef(attribute.target, attribute, anchor, `typeof ${tagName} !== 'function'`);
      }
    }
  }

  // Blocks

  /**
   * Renders a portal. Without a target, the body goes to the end of the page,
   * between markers with its scope ID. With a target, the client renders it
   * into the target when the page loads.
   */
  private emitPortal(block: Block & { kind: 'portal' | 'head' }, scope: Scope): void {
    const body = this.plan.bodyScopes.get(block.body)!;
    // A comment marks the place where a portal is written, so its content goes when the place
    // does, and its cleanups run in the order of the markup. A `#head` needs one only where its
    // place can leave while the scope that writes it stays.
    const target = block.kind === 'portal' && block.target;
    const marked = block.kind === 'portal' || this.movesAway(block);
    if (target) {
      // The client makes the body later, so the comment names what writes it.
      const owner = instanceScope(this.plan, body.parent!);
      const name = this.scopeVar(owner);
      this.html(`<!--q${body.id}:`);
      this.code(this.isInside(owner) ? name : `${name}.id`);
      this.html('-->');
      const anchor = this.anchor(scope, block)!;
      this.html('<template b-b="');
      this.code(anchor.scope);
      this.html(`:${anchor.index}" b-client="load=${this.plan.id}#k${body.id}"></template>`);
      this.plan.portals = true;
      return;
    }
    if (marked) {
      // Each body has its own place, which the comment names.
      this.createScope(body);
      this.html('<!--q');
      this.code(this.scopeVar(body));
      this.html('-->');
      this.plan.portals = true;
    }
    const name = this.unique('portal');
    this.line(`const ${name} = ${this.wait}(${this.async}() => {`);
    const fn = this.currentFn;
    this.line(`let $$html = '';`);
    if (!marked) {
      this.createScope(body);
    }
    this.html('<!--P');
    this.code(this.scopeVar(body));
    this.html('-->');
    this.headBlocks += block.kind === 'head' ? 1 : 0;
    this.atTopLevel(() => this.emitBody(block.body, false), '0');
    this.headBlocks -= block.kind === 'head' ? 1 : 0;
    this.html('<!--/P-->');
    this.flush();
    // In the browser, the body clones its markup when it can.
    const cloned =
      this.options.mode === 'client' &&
      this.options.hoist !== undefined &&
      cloneLines(this, this.options.hoist, fn, block.body);
    this.line(cloned ? 'return $$f;' : 'return $$html;');
    this.close('})();');
    // `#head` content goes to the document's head, and portal content to the end of the page.
    this.line(`${this.helper(block.kind === 'head' ? 'head' : 'portal')}(${name});`);
  }

  /** True for a block in the children of a component or in a `#template`, which can go anywhere. */
  private movesAway(block: Block): boolean {
    for (const node of this.plan.childrenRenders.keys()) {
      if (node.start <= block.start && block.end <= node.end) {
        return true;
      }
    }
    for (const template of this.file.templates) {
      if (template.start <= block.start && block.end <= template.end) {
        return true;
      }
    }
    return false;
  }

  /**
   * Renders a `#loading` block. When the memos that its body reads are
   * ready, and the body waits for nothing else, the body renders in place,
   * in the ID space of its boundary. Otherwise the fallback renders, and the
   * body renders after the rest of the page, so data that the body waits
   * for does not hold up the page. The memos that the body reads with
   * `await` are ready here, because the render around the block waited for
   * them.
   */
  private emitLoading(block: Block & { kind: 'loading' }, scope: Scope): void {
    const boundary = this.unique('boundary');
    const body = this.plan.bodyScopes.get(block.body)!;
    const memos: Declaration[] = [];
    const names: string[] = [];
    for (const declaration of awaitedMemos(this.plan, body, this.blocking)) {
      if (!this.inline.has(declaration)) {
        memos.push(declaration);
        names.push(promiseName(declaration.name));
      }
    }
    const inPlace = !mayWait(this.plan, block.body.children);
    if (inPlace && memos.length === 0) {
      // Nothing can hold the body up, so it always renders in place.
      this.line('$$ctx.enter();');
      this.emitLoadingBody(block, scope);
      this.line('$$ctx.leave();');
      return;
    }
    this.line(`const ${boundary} = $$ctx.boundary();`);
    if (inPlace) {
      // A `#reveal` around the block, in this file or in a component that renders it, can hold a
      // body that is ready, so it shows in its turn.
      this.line(`if ($$b.settled([${names.join(', ')}]) && $$ctx.mayShow()) {`);
      this.line(`$$ctx.enter(${boundary});`);
      for (const declaration of memos) {
        this.line(`const ${declaration.name} = $$b.read(${promiseName(declaration.name)});`);
      }
      this.emitLoadingBody(block, scope);
      this.line('$$ctx.leave();');
      this.close('} else {');
    }
    this.html('<!--l');
    this.code(boundary);
    this.html('-->');
    if (block.fallback) {
      // `#reveal (collapsed)` holds the fallback in a template until the body before it shows.
      this.code(`$$ctx.fallbackStart(${boundary})`);
      this.line('{');
      this.emitBody(block.fallback);
      this.close();
      this.code(`$$ctx.fallbackEnd(${boundary})`);
    }
    this.html('<!--/l-->');
    this.line(`$$ctx.defer(${boundary}, async ($$ctx) => {`);
    this.line(`let $$html = '';`);
    for (const declaration of memos) {
      this.awaitHeld(declaration);
    }
    this.emitLoadingBody(block, scope);
    this.flush();
    this.line('return $$html;');
    this.close('});');
    if (inPlace) {
      this.close();
    }
  }

  /**
   * In the browser, a `#loading` block renders as a streamed one shows: `$$b.loading` renders the
   * body in a boundary, and the fallback while a wait of the body has not ended. The body counts
   * the memos that it reads from outside, which the server waits for in the block. The block
   * joins the `#reveal` block whose body renders it.
   */
  private emitClientLoading(block: Block & { kind: 'loading' }, scope: Scope): void {
    const body = this.plan.bodyScopes.get(block.body)!;
    const reads: Declaration[] = [];
    for (const declaration of awaitedMemos(this.plan, body, this.blocking)) {
      if (mayLoad(declaration)) {
        reads.push(declaration);
      }
    }
    const args = [
      this.bodyFunction(
        '',
        () => {
          if (reads.length > 0) {
            this.line(this.countLoadsCall(scope, reads));
          }
          this.emitLoadingBody(block, scope);
        },
        body,
      ),
    ];
    const fallback = block.fallback;
    if (fallback) {
      args.push(
        this.bodyFunction('', () => this.emitBody(fallback), this.plan.bodyScopes.get(fallback)),
      );
    }
    this.code(`$$b.nodes($$b.loading(${args.join(', ')}))`);
  }

  /**
   * The body of a `#loading` block. With a header, its markers carry the scope and the anchor of
   * the block, so the browser finds the body to hide while a memo of the header loads.
   */
  private emitLoadingBody(block: Block & { kind: 'loading' }, scope: Scope): void {
    if (this.options.mode === 'client') {
      // The body writes its markers after its script, with its markup. For a body that waits
      // at an `await`, that is the rest of the render, so the body clones its template.
      this.emitBody(block.body, true, () => this.open(scope, block, '1'));
    } else {
      this.open(scope, block, '1');
      this.emitBody(block.body);
    }
    this.end(block);
  }

  /**
   * Registers the `#catch` body of a `#try` on the server, and returns the name of the function
   * that ends the registration. The body renders again here for an error that comes after the
   * page is sent, in a context of its own.
   */
  private emitCatcher(block: Block & { kind: 'try' }, scope: Scope): string | undefined {
    // A `#try` that holds no `#loading` body and no component has nothing to catch later.
    const anchor = holdsStream(block) ? this.anchor(scope, block) : undefined;
    if (!anchor) {
      return undefined;
    }
    const end = this.unique('end');
    const raised = this.unique('raised');
    this.line(
      `const ${end} = $$ctx.catcher(${anchor.scope} + ${JSON.stringify(`:${anchor.index}`)}, async ($$ctx, ${raised}) => {`,
    );
    this.line(`let $$html = '';`);
    if (block.error) {
      this.line(`const ${block.error.name} = $$b.caught(${raised}, $$ctx);`);
    }
    if (block.reset) {
      this.line(`const ${block.reset.name} = undefined;`);
    }
    this.emitBody(block.fallback);
    this.flush();
    this.line('return $$html;');
    this.close('});');
    return end;
  }

  /**
   * Renders the fallback of a `#defer` block between the markers of a
   * boundary, and a template that the loader starts when the trigger fires.
   * The body renders only in the request for it, and replaces the fallback
   * as a `#loading` body does.
   */
  private emitDefer(block: Block & { kind: 'defer' }, scope: Scope): void {
    const boundary = this.unique('boundary');
    const anchor = this.anchor(scope, block)!;
    const body = this.plan.bodyScopes.get(block.body)!;
    this.line(`const ${boundary} = $$ctx.boundary();`);
    this.html('<template b-b="');
    this.code(anchor.scope);
    this.html(`:${anchor.index}" b-defer="${block.trigger}:`);
    this.code(boundary);
    this.html(':');
    this.code('$$ctx.base()');
    this.html('"></template><!--l');
    this.code(boundary);
    this.html('-->');
    if (block.fallback) {
      this.line('{');
      this.emitBody(block.fallback);
      this.close();
    }
    this.html('<!--/l-->');
    this.code(`$$ctx.holdFallback(${boundary})`);
    this.line(
      `$$ctx.deferBlock(${boundary}, ${anchor.scope} + ${JSON.stringify(`:${anchor.index}`)}, async ($$ctx) => {`,
    );
    this.line(`let $$html = '';`);
    for (const declaration of awaitedMemos(this.plan, body, this.blocking)) {
      if (this.inline.has(declaration)) {
        continue;
      }
      this.awaitHeld(declaration);
    }
    this.emitBody(block.body);
    this.flush();
    this.line('return $$html;');
    this.close('});');
  }

  /**
   * Writes the markers of a nested `#if` or `#for` of a clone, with nothing between them, and
   * the call that fills the block after the clone. Returns false for a block that renders inline.
   */
  private emitFill(block: Block, scope: Scope): boolean {
    // A block in the function of children renders there, which the calls of a clone do not fill.
    // A windowed list renders its first items inline.
    const windowed = block.kind === 'for' && block.window !== undefined;
    const fill = this.currentFn === 0 && !windowed ? this.options.fills?.(block) : undefined;
    const anchor = fill && this.anchor(scope, block);
    if (!fill || !anchor) {
      return false;
    }
    let call: string;
    const headers: Expression[] = [];
    if (fill.kind === 'if' && block.kind === 'if') {
      for (const branch of block.branches) {
        headers.push(branch.condition);
      }
      // The index of the branch that shows, or of the fallback, or -1.
      let index = block.fallback ? String(block.branches.length) : '-1';
      for (let at = block.branches.length - 1; at >= 0; at--) {
        index = `${this.expression(block.branches[at]!.condition)} ? ${at} : ${index}`;
      }
      call = `$$b.fillBranch($$m, ${anchor.scope}, ${anchor.index}, ${index}, [${fill.renders.join(', ')}])`;
    } else if (fill.kind === 'for' && block.kind === 'for') {
      headers.push(block.list);
      call = `$$b.fillList($$m, ${anchor.scope}, ${anchor.index}, $$b.toList(${this.expression(block.list)}), ${fill.render})`;
    } else {
      return false;
    }
    // A header that calls code that can read a memo that is still loading waits for it.
    if (this.settledMemos(headers, scope)?.pend) {
      call = `$$b.fillPend(${anchor.scope}, () => { ${call}; })`;
    }
    this.open(scope, block, fill.kind === 'if' ? '-1' : undefined);
    this.end(block);
    this.fills.set(`${anchor.scope}:${anchor.index}`, call);
    return true;
  }

  /**
   * Emits a function that renders a body, as a constant, and returns its name. The function
   * clones its markup when it can, and gives its HTML otherwise.
   */
  private bodyFunction(params: string, content: () => void, scope?: Scope): string {
    const name = this.unique('body');
    this.line(`const ${name} = (${params}) => {`);
    const fn = this.currentFn;
    this.line(`let $$html = '';`);
    // The script of the body can split the function at `await $memo`.
    this.splitBody(scope, content, () => {
      this.flush();
      // The functions of children render HTML.
      const cloned =
        this.options.hoist !== undefined && cloneLines(this, this.options.hoist, fn, scope?.body);
      this.line(this.returnLine(fn, cloned));
    });
    this.close('};');
    return name;
  }

  /**
   * In the browser, an `#if`, a `#switch`, a `#for` or a `#repeat` that renders where it is
   * builds its nodes with a function for each body, so the markup around it and its bodies can
   * clone. `branchNodes` and `listNodes` write its markers, when it has them.
   */
  private emitNodesBlock(block: Block, scope: Scope): boolean {
    if (this.options.mode !== 'client' || !this.options.hoist) {
      return false;
    }
    const anchor = this.anchor(scope, block);
    const marks = anchor ? `${anchor.scope}, ${anchor.index}` : 'undefined, undefined';
    if (block.kind === 'if' || block.kind === 'switch') {
      const branches = block.kind === 'if' ? block.branches : block.cases;
      const bodies: string[] = [];
      for (const branch of branches) {
        bodies.push(
          this.bodyFunction(
            '',
            () => this.emitBody(branch.body),
            this.plan.bodyScopes.get(branch.body),
          ),
        );
      }
      const fallback = block.fallback;
      const other =
        fallback &&
        this.bodyFunction('', () => this.emitBody(fallback), this.plan.bodyScopes.get(fallback));
      // The index of the branch that shows, then its function.
      let index = other ? String(branches.length) : '-1';
      for (let at = branches.length - 1; at >= 0; at--) {
        index = `${this.expression(branches[at]!.condition)} ? ${at} : ${index}`;
      }
      const names = `[${[...bodies, ...(other ? [other] : [])].join(', ')}]`;
      const conditions: Expression[] = [];
      for (const branch of branches) {
        conditions.push(branch.condition);
      }
      this.code(
        `$$b.nodes($$b.branchNodes(${marks}, ${index}, ${names}))`,
        this.settledMemos(conditions, scope),
      );
      return true;
    }
    if (block.kind === 'for' && block.window !== undefined && anchor) {
      this.emitWindowNodes(block, block.window, anchor);
      return true;
    }
    if (block.kind === 'for' || block.kind === 'repeat') {
      const item = this.unique('item');
      const index = this.unique('index');
      const body = this.bodyFunction(
        `${item}, ${index}`,
        () => this.emitItem(block, item, index),
        this.plan.bodyScopes.get(block.body),
      );
      const fallback = block.fallback;
      const other =
        fallback &&
        this.bodyFunction('', () => this.emitBody(fallback), this.plan.bodyScopes.get(fallback));
      const items =
        block.kind === 'for'
          ? `$$b.toList(${this.expression(block.list)})`
          : `Array.from({ length: ${this.expression(block.count)} }, (_, index) => index)`;
      this.code(
        `$$b.nodes($$b.listNodes(${marks}, ${items}, ${body}, ${other ?? 'undefined'}))`,
        this.settledMemos([block.kind === 'for' ? block.list : block.count], scope),
      );
      return true;
    }
    if (block.kind === 'offscreen') {
      // The marker says which of the two it is: 1 for a body that renders, and -1 for one that
      // has not rendered yet.
      const body = this.bodyFunction(
        '',
        () => this.emitBody(block.body),
        this.plan.bodyScopes.get(block.body),
      );
      this.code(
        `$$b.nodes($$b.offscreenNodes(${marks}, ${this.expression(block.visible)}, ${body}))`,
        this.settledMemos([block.visible], scope),
      );
      return true;
    }
    return false;
  }

  /**
   * In the browser, a windowed `#for` renders its first items, between spacers that give it the
   * height of the rest, and starts the window of the browser. See `windowStart` of the core.
   */
  private emitWindowNodes(
    block: Block & { kind: 'for' },
    windowed: NonNullable<(Block & { kind: 'for' })['window']>,
    anchor: { scope: string; index: number },
  ): void {
    const list = this.unique('list');
    const shown = this.unique('shown');
    // In the browser, the tag is known where the list is.
    const spacer = this.parentSpacer() ?? 'div';
    this.line('{');
    this.line(`const ${list} = $$b.toList(${this.expression(block.list)});`);
    this.line(
      `const ${shown} = Math.min(${list}.length, ${windowed.count ? this.expression(windowed.count) : '20'});`,
    );
    const item = this.unique('item');
    const index = this.unique('index');
    const body = this.bodyFunction(
      `${item}, ${index}`,
      () => this.emitItem(block, item, index),
      this.plan.bodyScopes.get(block.body),
    );
    const fallback = block.fallback;
    const other =
      fallback &&
      this.bodyFunction('', () => this.emitBody(fallback), this.plan.bodyScopes.get(fallback));
    this.html(
      `<${spacer} data-window="before" aria-hidden="true" style="height: 0px"></${spacer}>`,
    );
    this.code(
      `$$b.nodes($$b.listNodes(${anchor.scope}, ${anchor.index}, ${list}.slice(0, ${shown}), ${body}, ${other ?? 'undefined'}))`,
    );
    this.html(`<${spacer} data-window="after" aria-hidden="true" style="height: `);
    this.code(`((${list}.length - ${shown}) * (${this.expression(windowed.height)}))`);
    this.html(`px"></${spacer}><template b-b="`);
    this.code(anchor.scope);
    this.html(
      `:${anchor.index}" b-client="load=${this.plan.id}#${nameWindow(this.plan, block)}"></template>`,
    );
    this.close();
  }

  /**
   * In the browser, a `#try` that renders where it is gives its body and its `#catch` body as
   * functions, so the markup around it and both bodies can clone. `tryNodes` runs the body, and
   * the `#catch` body when it throws.
   */
  private emitTryNodes(block: Block & { kind: 'try' }, scope: Scope): void {
    const bodyScope = this.plan.bodyScopes.get(block.body);
    const body = this.bodyFunction(
      '',
      () => {
        for (const line of this.options.deferred?.get(bodyScope!) ?? []) {
          this.line(line);
        }
        this.emitBody(block.body);
      },
      bodyScope,
    );
    const error = this.unique('error');
    const fallback = this.bodyFunction(
      error,
      () => {
        if (block.error) {
          this.line(`${this.keyword(block.error)} ${block.error.name} = ${error};`);
        }
        if (block.reset) {
          this.line(`const ${block.reset.name} = undefined;`);
        }
        this.emitBody(block.fallback);
      },
      this.plan.bodyScopes.get(block.fallback),
    );
    // A wait of the body that fails ends in the boundary of the `#try`, and `fail` shows the
    // `#catch` body in its place, as for any error of client code in the body.
    const caught = this.plan.anchors.has(block) && tryCatchesClient(this.plan.graph.model, block);
    this.open(scope, block);
    this.code(`$$b.nodes($$b.tryNodes(${body}, ${fallback}${caught ? ', 1' : ''}))`);
    this.end(block);
  }

  /**
   * On the server, the place of markup here, as code. 1 when raw HTML inserted here stays between
   * two comments around it, as siblings, in the browser's parse: the element around holds flow
   * content, and no element above it reads its content as text, moves it (tables, `<select>`) or
   * keeps it out of the document (`<template>`). 0 when it may not. At the top level of the
   * component or of children, the elements above are the caller's, so the place comes from it:
   * `$$place`, which is 2 at the top of the page, where the parser may move markup into the body.
   */
  private place(): string {
    if (this.options.mode !== 'server') {
      return '0';
    }
    for (const tag of this.elements) {
      if (NOT_PRINTABLE.has(tag)) {
        return '0';
      }
    }
    const parent = this.elements.at(-1);
    if (parent === undefined) {
      return this.topPlace;
    }
    if (!PRINTABLE_PARENTS.has(parent)) {
      return '0';
    }
    // In the `<body>` of the page, nothing of the caller is above.
    if (this.elements.includes('body')) {
      return '1';
    }
    return this.topPlace === '0' ? '0' : `${this.topPlace} && 1`;
  }

  /** The tag of a spacer in the element around, for a row of a table or an item of a list. */
  private parentSpacer(): string | undefined {
    const parent = this.elements.at(-1);
    if (parent === undefined) {
      return undefined;
    }
    if (/^(tbody|thead|tfoot|table)$/.test(parent)) {
      return 'tr';
    }
    return /^(ul|ol|menu)$/.test(parent) ? 'li' : undefined;
  }

  /**
   * The tag of the spacers of a windowed list, as code: a row in a table, an item in a list, or
   * a `div`. In the children of a component, the element is the one where the component inserts
   * them, which the render gives as `$$ctx.tag`.
   */
  private spacerTag(): string {
    if (this.elements.length > 0) {
      return JSON.stringify(this.parentSpacer() ?? 'div');
    }
    return this.options.mode === 'server' ? `$$b.spacerTag($$ctx)` : `'div'`;
  }

  private open(scope: Scope, block: Block, suffix?: string): void {
    const anchor = this.anchor(scope, block);
    if (anchor) {
      this.html('<!--b');
      this.code(anchor.scope);
      this.html(`:${anchor.index}${suffix === undefined ? '' : `:${suffix}`}-->`);
    }
  }

  private end(block: Block): void {
    if (this.plan.anchors.has(block)) {
      this.html('<!--/b-->');
    }
  }

  private emitBlock(block: Block, scope: Scope): void {
    if (this.emitFill(block, scope) || this.emitNodesBlock(block, scope)) {
      return;
    }
    switch (block.kind) {
      case 'if':
      case 'switch': {
        const branches = block.kind === 'if' ? block.branches : block.cases;
        const fallback = block.fallback;
        for (const [index, branch] of branches.entries()) {
          if (index === 0) {
            this.line(`if ${this.expression(branch.condition)} {`);
          } else {
            this.close(`} else if ${this.expression(branch.condition)} {`);
          }
          this.open(scope, block, String(index));
          this.emitBody(branch.body);
          this.end(block);
        }
        this.close('} else {');
        this.open(scope, block, fallback ? String(branches.length) : '-1');
        if (fallback) {
          this.emitBody(fallback);
        }
        this.end(block);
        this.close();
        return;
      }
      case 'for':
      case 'repeat': {
        const list = this.unique('list');
        const item = this.unique('item');
        const index = this.unique('index');
        this.line('{');
        if (block.kind === 'for') {
          // An array is read in place. Other iterables become one.
          const value = `${list}v`;
          this.line(`const ${value} = ${this.expression(block.list)};`);
          this.line(`const ${list} = Array.isArray(${value}) ? ${value} : Array.from(${value});`);
        } else {
          this.line(
            `const ${list} = Array.from({ length: ${this.expression(block.count)} }, (_, index) => index);`,
          );
        }
        // A windowed list renders its first items, between spacers that give it the height of
        // the rest, and starts the window of the browser. See `windowStart` of the core.
        const windowed = block.kind === 'for' && block.window ? block.window : undefined;
        const shown = windowed && this.unique('shown');
        const spacer = windowed && this.spacerTag();
        if (windowed) {
          this.line(
            `const ${shown} = Math.min(${list}.length, ${windowed.count ? this.expression(windowed.count) : '20'});`,
          );
          this.html(`<`);
          this.code(spacer!);
          this.html(` data-window="before" aria-hidden="true" style="height: 0px"></`);
          this.code(spacer!);
          this.html('>');
        }
        this.open(scope, block);
        const from = this.itemSource(block);
        const source = from && this.unique('source');
        if (source) {
          // One array for the list, which every item shares.
          this.line(`const ${source} = ${from};`);
        }
        // An indexed loop, without an iterator and an `[index, item]` pair for each item.
        this.line(`for (let ${index} = 0; ${index} < ${shown ?? `${list}.length`}; ${index}++) {`);
        this.line(`const ${item} = ${list}[${index}];`);
        this.emitItem(block, item, index, source);
        this.close();
        if (block.fallback) {
          this.line(`if (${list}.length === 0) {`);
          this.emitBody(block.fallback);
          this.close();
        }
        this.end(block);
        if (windowed) {
          const anchor = this.anchor(scope, block)!;
          this.html(`<`);
          this.code(spacer!);
          this.html(` data-window="after" aria-hidden="true" style="height: `);
          this.code(`((${list}.length - ${shown}) * (${this.expression(windowed.height)}))`);
          this.html(`px"></`);
          this.code(spacer!);
          this.html('><template b-b="');
          this.code(anchor.scope);
          this.html(
            `:${anchor.index}" b-client="load=${this.plan.id}#${nameWindow(this.plan, block)}"></template>`,
          );
        }
        this.close();
        return;
      }
      case 'try': {
        if (this.options.mode === 'client' && this.options.hoist) {
          this.emitTryNodes(block, scope);
          return;
        }
        const before = this.unique('before');
        const error = this.unique('error');
        const server = this.options.mode === 'server';
        const mark = server ? this.unique('mark') : undefined;
        this.open(scope, block);
        this.flush();
        this.line(`const ${before} = $$html;`);
        if (mark) {
          this.line(`const ${mark} = $$ctx.mark();`);
        }
        // A `#loading` body inside that fails after the page is sent renders the `#catch` body then.
        const end = server ? this.emitCatcher(block, scope) : undefined;
        this.line('try {');
        if (
          !server &&
          this.options.hoist &&
          this.plan.anchors.has(block) &&
          tryCatchesClient(this.plan.graph.model, block)
        ) {
          // A wait of the body that fails ends in the boundary of the `#try`, and `fail` shows the
          // `#catch` body in its place, as for any error of client code in the body.
          const fn = this.bodyFunction(
            '',
            () => this.emitBody(block.body),
            this.plan.bodyScopes.get(block.body),
          );
          this.code(`$$b.nodes($$b.attempt(${fn}))`);
        } else {
          this.emitInlineBody(block.body);
        }
        this.close(`} catch (${error}) {`);
        this.line(`$$html = ${before};`);
        // The body's markup is not sent, so the page must not keep what it added: its
        // scopes, stylesheets, portals, head markup and `#loading` bodies.
        if (mark) {
          this.line(`$$ctx.restore(${mark});`);
        }
        if (block.error) {
          // On the server the page state carries this value, so production sends a safe error.
          this.line(
            `${this.keyword(block.error)} ${block.error.name} = ${server ? `$$b.caught(${error}, $$ctx)` : error};`,
          );
        }
        if (block.reset) {
          this.line(`const ${block.reset.name} = undefined;`);
        }
        this.emitBody(block.fallback);
        if (end) {
          this.close('} finally {');
          this.line(`${end}();`);
        }
        this.close();
        this.end(block);
        return;
      }
      case 'client': {
        const anchor = this.anchor(scope, block)!;
        const body = this.plan.bodyScopes.get(block.body)!;
        this.html('<template b-b="');
        this.code(anchor.scope);
        this.html(
          `:${anchor.index}" b-client="${block.trigger}=${this.plan.id}#k${body.id}"></template>`,
        );
        this.open(scope, block);
        if (block.fallback) {
          this.line('{');
          this.emitBody(block.fallback);
          this.close();
        }
        this.end(block);
        return;
      }
      case 'defer':
        if (this.options.mode === 'server') {
          this.emitDefer(block, scope);
        } else {
          // Markup that the browser renders cannot be rendered again on the server, so it keeps
          // the fallback. The compiler cannot see this when a parent in another file renders it.
          this.line(`$$b.deferInBrowser(${JSON.stringify(this.plan.id)});`);
          if (block.fallback) {
            this.line('{');
            this.emitBody(block.fallback);
            this.close();
          }
        }
        return;
      case 'loading':
        if (this.options.mode === 'server') {
          this.emitLoading(block, scope);
          return;
        }
        this.emitClientLoading(block, scope);
        return;
      case 'portal':
      case 'head':
        this.emitPortal(block, scope);
        return;
      case 'offscreen':
        // A hidden body renders the first time it shows. The marker says which of the two
        // it is: 1 for a body that renders, and -1 for one that has not rendered yet.
        this.line(`if ${this.expression(block.visible)} {`);
        this.open(scope, block, '1');
        this.emitBody(block.body);
        this.end(block);
        this.close('} else {');
        this.open(scope, block, '-1');
        this.end(block);
        this.close();
        return;
      default:
        // `#key` renders its body in place.
        this.open(scope, block);
        this.line('{');
        this.emitInlineBody(block.body);
        this.close();
        this.end(block);
    }
  }
}

/**
 * The classes of an element, or undefined when it can have classes that are
 * not known. Code can add classes to an element that it has a ref to or that
 * it handles events of, such as `event.currentTarget.classList`.
 */
function staticClasses(attributes: Attribute[]): string[] | undefined {
  const classes: string[] = [];
  for (const attribute of attributes) {
    if (
      attribute.kind === 'spread' ||
      attribute.kind === 'computed' ||
      attribute.kind === 'ref' ||
      attribute.kind === 'event'
    ) {
      return undefined;
    }
    if (
      (attribute.kind === 'static' || attribute.kind === 'value') &&
      attribute.name.toLowerCase() === 'class'
    ) {
      if (attribute.kind === 'value') {
        return undefined;
      }
      if (attribute.value !== true) {
        for (const name of attribute.value.split(/\s+/)) {
          if (name) {
            classes.push(name);
          }
        }
      }
    }
  }
  return classes;
}

/** A class of a literal `class` value, with the code of its condition if it has one. */
export interface ClassPart {
  name: string;
  condition?: string;
}

/** The entities that escape the characters of a class in an attribute. */
const CLASS_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '"': '&quot;' };

/** Escapes a class for an attribute, as the runtime does. */
function escapeClass(name: string): string {
  return name.replace(/[&<"]/g, (char) => CLASS_ESCAPES[char]!);
}

/**
 * The classes of a literal `class` value, such as `{ done: todo.done }` or
 * `['todo', { done: todo.done }]`, in the order that the runtime joins them.
 * `slice` returns the compiled code of a range of the source. Returns
 * undefined for a value that only the runtime can read, such as one with a
 * spread or a computed key.
 */
export function literalClasses(
  value: oxc.Node,
  slice: (start: number, end: number) => string,
): ClassPart[] | undefined {
  if (value.type !== 'ObjectExpression' && value.type !== 'ArrayExpression') {
    return undefined;
  }
  const parts: ClassPart[] = [];
  function visit(node: oxc.Node | null): boolean {
    // A hole in an array renders nothing.
    if (node === null) {
      return true;
    }
    if (node.type === 'Literal' && typeof node.value === 'string') {
      if (node.value !== '') {
        parts.push({ name: node.value });
      }
      return true;
    }
    if (node.type === 'ArrayExpression') {
      for (const element of node.elements) {
        if (!visit(element)) {
          return false;
        }
      }
      return true;
    }
    if (node.type !== 'ObjectExpression') {
      return false;
    }
    const names = new Set<string>();
    for (const property of node.properties) {
      if (
        property.type !== 'Property' ||
        property.kind !== 'init' ||
        property.method ||
        property.computed
      ) {
        return false;
      }
      const { key } = property;
      let name: string | undefined;
      if (key.type === 'Identifier') {
        name = key.name;
      } else if (key.type === 'Literal' && typeof key.value === 'string') {
        name = key.value;
      }
      // The runtime puts keys like `1` first, `__proto__` sets the prototype, a key that
      // comes again keeps its first place, and an empty key adds a space.
      if (!name || /^\d+$/.test(name) || name === '__proto__' || names.has(name)) {
        return false;
      }
      names.add(name);
      const constant = property.value;
      if (
        constant.type === 'Literal' &&
        (constant.value === null || ['boolean', 'number', 'string'].includes(typeof constant.value))
      ) {
        // A literal condition such as `true` is known now.
        if (constant.value) {
          parts.push({ name });
        }
        continue;
      }
      let condition = slice(property.value.start, property.value.end);
      if (property.shorthand) {
        // A shorthand property that the compiler rewrites becomes `name: value`.
        const whole = slice(property.start, property.end);
        if (whole.startsWith(`${name}: `)) {
          condition = whole.slice(name.length + 2);
        } else if (unmarked(whole) !== name) {
          return false;
        }
      }
      parts.push({ name, condition });
    }
    return true;
  }
  return visit(value) ? parts : undefined;
}

/**
 * The code of the text that the runtime makes of a literal class value,
 * for the client to set. An empty text removes the attribute.
 */
export function classText(classes: ClassPart[]): string {
  let plain = true;
  const names: string[] = [];
  for (const part of classes) {
    if (part.condition !== undefined) {
      plain = false;
    }
    names.push(part.name);
  }
  if (plain) {
    return JSON.stringify(names.join(' '));
  }
  const [first] = classes;
  if (classes.length === 1 && first) {
    return `((${first.condition}) ? ${JSON.stringify(first.name)} : "")`;
  }
  const pieces: string[] = [];
  for (const part of classes) {
    const text = JSON.stringify(` ${part.name}`);
    pieces.push(part.condition === undefined ? text : `((${part.condition}) ? ${text} : "")`);
  }
  return `(${pieces.join(' + ')}).slice(1)`;
}

/** The value of a style variable, with the text around its interpolation, such as a unit. */
export function variableValue(
  variable: { prefix: string; suffix: string },
  expression: string,
): string {
  return variable.prefix || variable.suffix
    ? `$$b.affix(${JSON.stringify(variable.prefix)}, ${expression}, ${JSON.stringify(variable.suffix)})`
    : expression;
}

/** True for the name of an import, in parentheses or not. */
function isImported(node: oxc.Node, scope: Scope): boolean {
  while (node.type === 'ParenthesizedExpression') {
    node = node.expression;
  }
  return node.type === 'Identifier' && lookup(scope, node.name)?.kind === 'import';
}
