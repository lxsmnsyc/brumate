import type {
  Block,
  Body,
  ComponentNode,
  DynamicTagNode,
  ElementNode,
  EventAttribute,
  GlobalListenerNode,
  Range,
  RefAttribute,
  TemplateDecl,
} from './ast.ts';
import type { oxc } from './oxc.ts';

export type ScopeKind = 'module' | 'component' | 'body' | 'template';

export interface Scope {
  id: number;
  kind: ScopeKind;
  parent?: Scope;
  children: Scope[];
  declarations: Map<string, Declaration>;
  /** The block that owns a body scope. */
  block?: Block;
  /** The body or template that a scope holds. */
  body?: Body;
  template?: TemplateDecl;
}

export type DeclarationKind =
  | 'import'
  | 'module'
  | 'prop'
  | 'props-rest'
  | 'signal'
  | 'memo'
  | 'async-memo'
  | 'function'
  | 'server-function'
  | 'const'
  | 'let'
  | 'item'
  | 'index'
  | 'error'
  | 'reset'
  | 'template'
  | 'template-param'
  | 'context'
  | 'action';

export interface Declaration {
  id: number;
  name: string;
  kind: DeclarationKind;
  scope: Scope;
  range: Range;
  /** The site of a function, a server function or a memo. */
  site?: Site;
  /** The block that declares an item, an index, an error or a reset function. */
  block?: Block;
  reads: Reference[];
  writes: Reference[];
  /**
   * The prop that a destructured prop reads, such as `user` for
   * `const { user: { name } } = $props()`. Undefined for the props object.
   */
  propKey?: string;
  /** True for a prop whose `$props<T>` type is written as `Promise<...>`, or a union with one. */
  promise?: boolean;
  /**
   * True for a value that cannot hold a call of a `#template`: a prop typed as strings, numbers,
   * booleans or literals only, and a signal that starts as such a literal.
   */
  plain?: boolean;
  /** For a prop of a props type that the file writes out, the declared type of the prop. */
  propType?: oxc.Node;
  /** True for an import or a module variable that is a signal or a memo of a module. */
  moduleSignal?: boolean;
  /** True for the props object (`const props = $props()`) and the rest of `$props()`. */
  whole?: boolean;
  /** For `const result = $action(fn)`, the name of the server function. */
  action?: string;
  /** True for a server function that a server function refreshes with `refresh(fn)`. */
  refreshed?: boolean;
  /** For an import, the module and the name that it imports, such as `default`. */
  imported?: { source: string; name: string };
  /** For an import of a function of a `'use server'` file, the ID of the function. */
  serverImport?: string;
  /**
   * For an import that a component passes as a prop, true when it can be a function, so the
   * prop passes it as a reference that the browser can call. See `mayExportFunction`.
   */
  callable?: boolean;
  /**
   * For `let shown = $optimistic(source)`, the value it follows. A write sets
   * a guess, until the source changes or the server calls of the page finish.
   */
  optimistic?: Declaration;
  /**
   * For a `$store` of an imported memo of a module, true: the memo can throw, and the slot then
   * holds the error, so each read of it throws as a read of a memo does.
   */
  moduleMemo?: boolean;
  /**
   * For `$debounced(value, ms)` and `$throttled(value, ms)`, how the browser
   * writes the memo: after the value stops changing for `ms`, or at most once every `ms`.
   */
  timing?: { kind: 'debounced' | 'throttled'; ms: number };
  /** For `$gate(value, guard)`, the site of the guard function. */
  gate?: Site;
  /** For `let name = $searchParam(name, options)`, the call. */
  searchParam?: oxc.CallExpression;
  /** For `let name = $signal(value)`, the value. */
  init?: oxc.Node;
  /**
   * True for a memo declared with `$optimistic`, before its source is known,
   * and for a prop that the component destructures with `let`.
   */
  writable?: boolean;
  /** True for a signal or a writable prop that `$bind` passes to a child, which needs a slot. */
  bound?: boolean;
  /**
   * The props of components that the binding passes the declaration to, and `value` or `checked`
   * of an input. A signal that only `ref` binds holds an element that the browser fills.
   */
  boundAs?: Set<string>;
  /** True for `const name = await $memo(value)`: the render waits for the memo where it is declared. */
  awaited?: boolean;
  /** For `const name = $id()`, the position of the call among the `$id` calls of its scope. */
  idIndex?: number;
  /** For `const name = $isPassed(prop)`, the key of the prop. */
  passedKey?: string;
  /** For `const field = $getContext(Context)`, the context. */
  contextSource?: oxc.Node;
  /** For `const field = $getContext(Context, fallback)`, the value without a provider. */
  contextFallback?: oxc.Node;
  /**
   * For `const state = field ? $store(field.key) : undefined`, the name `field` in the test. The
   * variable is `undefined` when `field` is.
   */
  guard?: oxc.Node;
  /**
   * For `const name = $store(source)` and `let name = $store(source)`: the code that gives the
   * store or its context, the site of the argument, the key of the value of `$getContext` that
   * holds the store, the index of the source that the browser runs again to find the store (see
   * `SemanticModel.storeSources`), and whether `let` writes it.
   */
  store?: {
    source: oxc.Node;
    site: Site;
    path?: string;
    link?: number;
    write: boolean;
    /**
     * For a source that reads its store from a value that the page sends, such as a prop, what
     * that value is, as `the prop "s"`. The server refuses a store of another library there.
     */
    sent?: string;
    /**
     * True for `$store($getContext(Context, fallback))`, whose source is the context. The site is
     * then the fallback's, when there is one, which the browser runs again without a provider.
     */
    read?: boolean;
    /** The fallback of `$store($getContext(Context, fallback))`. */
    fallback?: oxc.Node;
  };
  /** Elements whose `ref` targets this declaration. */
  refs: { attribute: RefAttribute; element: ElementNode | DynamicTagNode; scope: Scope }[];
}

export interface Reference {
  range: Range;
  declaration: Declaration;
  site: Site;
  /** False inside `$untrack(…)`. */
  tracked: boolean;
  /** True inside a function that the site contains, such as an inline arrow function. */
  inFunction: boolean;
  /**
   * For `await name` of a memo, the range of the whole `await` expression.
   * The render around the read waits for the memo, and the read compiles to
   * a plain read of its value.
   */
  await?: Range;
}

export type SiteKind =
  | 'setup'
  | 'function'
  | 'server-function'
  | 'memo'
  | 'effect'
  | 'client'
  | 'insert'
  | 'attribute'
  | 'event'
  | 'prop'
  | 'spread'
  | 'tag'
  | 'block'
  | 'style'
  | 'provide'
  | 'title';

/** A place where code runs: a function, a statement or a markup expression. */
export interface Site {
  id: number;
  kind: SiteKind;
  scope: Scope;
  range: Range;
  node: oxc.Node;
  /** A short name for printing, such as `function add` or `insert`. */
  label: string;
  reads: Reference[];
  writes: Reference[];
  /** Functions, server functions and templates that the site references. */
  calls: Set<Declaration>;
  /**
   * The calls outside `$untrack`. The values that their functions read are
   * values that the site depends on.
   */
  trackedCalls: Set<Declaration>;
  /** True when the site calls through a context value or a prop, outside `$untrack`. */
  opaqueCalls?: boolean;
  /** The declaration that a function or memo site belongs to. */
  declaration?: Declaration;
  /** The element, component or listener of an attribute or event site. */
  owner?: ElementNode | ComponentNode | DynamicTagNode | GlobalListenerNode;
  event?: EventAttribute;
  /**
   * For a handler wrapped by `brumate/events`, such as `prevent(move, 'Enter')`,
   * the modifiers that `b-on` holds, such as `prevent(Enter)`.
   */
  modifiers?: string[];
  /** True for the handler prop of a component, such as `onPick=(…)`, which the child calls. */
  handlerProp?: boolean;
  /** The block whose header this site is. */
  block?: Block;
  /** The trigger of a `$client` site. */
  trigger?: 'visible' | 'idle' | 'load';
  /** True if the site awaits outside a nested function. */
  awaits: boolean;
  /** More code of the site, such as the context of `$setContext(context, value)`. */
  extra?: oxc.Node[];
  /** For the value of `$toStore(value)` in `$setContext`, the call: its update writes the store. */
  store?: oxc.CallExpression;
  /**
   * For the function of `$handler(fn, ...args)`, the call, which the server
   * turns into a reference that a spread can pass on, with its arguments.
   */
  handler?: oxc.CallExpression;
  /** For the function of `$bind(name, fn)`, the call, which passes it as the setter of the binding. */
  setter?: oxc.CallExpression;
}

export type Severity = 'error' | 'warning';

export interface Diagnostic {
  severity: Severity;
  message: string;
  range: Range;
}

export interface SemanticModel {
  module: Scope;
  component: Scope;
  scopes: Scope[];
  declarations: Declaration[];
  sites: Site[];
  /** The `$bind(name)` calls, with the declaration of their name. */
  /** The `$bind` calls, with the declaration of their name and the site of their setter. */
  bindings: { call: oxc.CallExpression; declaration: Declaration; setter?: Site }[];
  diagnostics: Diagnostic[];
  /**
   * The sources of `$store` that are not a context or a key of a `$getContext` value. The update
   * part exports them as functions of the scope, `z`, and the browser runs one on resume to find
   * the store again.
   */
  storeSources: Site[];
  /** The `$isPending(memo)` and `$resolve(memo)` calls, with the read of their memo. */
  pendingCalls: { reference: Reference; at: Range }[];
}

/**
 * Returns true if `scope` is `ancestor` or inside it.
 * @internal
 */
export function isWithin(scope: Scope, ancestor: Scope): boolean {
  for (let current: Scope | undefined = scope; current; current = current.parent) {
    if (current === ancestor) {
      return true;
    }
  }
  return false;
}

/**
 * Returns the memos and props that a memo reads, directly or through other
 * memos. A memo is pending while any of them loads. A prop loads when a
 * parent passes it a promise.
 */
export function upstreamMemos(declaration: Declaration): Declaration[] {
  const result = new Set<Declaration>();
  function visit(current: Declaration): void {
    for (const read of current.site?.reads ?? []) {
      const next = read.declaration;
      if (next === declaration || result.has(next)) {
        continue;
      }
      if (next.kind === 'memo' || next.kind === 'async-memo') {
        result.add(next);
        visit(next);
      } else if (next.kind === 'prop') {
        result.add(next);
      }
    }
  }
  visit(declaration);
  return [...result];
}

/** Finds a declaration by name, from `scope` outwards. */
export function lookup(scope: Scope, name: string): Declaration | undefined {
  for (let current: Scope | undefined = scope; current; current = current.parent) {
    const declaration = current.declarations.get(name);
    if (declaration) {
      return declaration;
    }
  }
  return undefined;
}

/** True for a type of strings, numbers, booleans, literals, null and undefined only, or a union of them. */
export function isPlainType(annotation: oxc.Node | undefined): boolean {
  if (annotation?.type === 'TSUnionType') {
    for (const type of annotation.types) {
      if (!isPlainType(type)) {
        return false;
      }
    }
    return true;
  }
  if (annotation?.type === 'TSParenthesizedType') {
    return isPlainType(annotation.typeAnnotation);
  }
  return (
    annotation?.type === 'TSStringKeyword' ||
    annotation?.type === 'TSNumberKeyword' ||
    annotation?.type === 'TSBooleanKeyword' ||
    annotation?.type === 'TSBigIntKeyword' ||
    annotation?.type === 'TSNullKeyword' ||
    annotation?.type === 'TSUndefinedKeyword' ||
    annotation?.type === 'TSLiteralType'
  );
}
