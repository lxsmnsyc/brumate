// Children, and the calls of `#template` values: markup that renders where it is inserted.

import { HAS_CHILDREN, HAS_CLIENT_HTML, HAS_TEMPLATES } from '../features.ts';
import { insertValue, isRaw } from '../html.ts';
import type { ScopeId } from '../shared.ts';
import { loadedFunction } from './code.ts';
import { holdPlace, insertHTML, markCloned, parseHTML } from './insert.ts';
import { resolve } from './references.ts';
import type { Handler } from './references.ts';
import { resolveScope } from './scopes.ts';
import { insertedChildren, scopes, templateNodes, updating } from './state.ts';
import type { Scope } from './state.ts';

/**
 * A `#template` of another component, which renders at once, as markup does. Its code loads
 * with the page, and updates wait for it.
 */
export function templateReference(
  ref: string,
  scope: Scope | undefined,
): (...args: unknown[]) => unknown {
  // The markup renders where the component inserts it, so it reads the contexts there, as
  // children do.
  return (...args) =>
    new TemplateCall(ref, scope, args, (at) => {
      const render = loadedFunction(ref);
      // The insert links the template's scope to where it is inserted.
      return render ? insertOut(render(scope, ...args), at) : '';
    });
}

/**
 * A call of a `#template` of the file, which an insert can update in place. `render` is the
 * template's code, and `owner` the scope that holds the template. The call renders as children
 * of its owner, where the component that gets it inserts it, so it reads the contexts there, as
 * on the server.
 */
export function templateCall(
  ref: string,
  owner: Scope | undefined,
  render: (...args: unknown[]) => unknown,
  args: unknown[],
): TemplateCall {
  return new TemplateCall(ref, owner, args, (at) => insertOut(render(...args), at));
}

/**
 * A call of a `#template` of a component that the page state holds, such as the value of a memo
 * that the server computed. The template's `T` export renders it with the owner, as the call of
 * the browser does, so each insert has its own scope and an insert updates it in place.
 */
export function sentCall(ref: string, owner: Scope | undefined, args: unknown[]): TemplateCall {
  return new TemplateCall(ref, owner, args, (at) => {
    const render = loadedFunction(ref);
    return render ? insertOut(render(owner, ...args), at) : '';
  });
}

/**
 * The output of a template that cloned its markup: the clone, and the template's scope, which the
 * insert links to its call.
 */
class RawNodes {
  readonly n: DocumentFragment;
  readonly s?: ScopeId;

  /** The nodes of the clone, once an insert took them. */
  private taken: Node[] | undefined;

  constructor(nodes: DocumentFragment, scope?: ScopeId) {
    this.n = nodes;
    this.s = scope;
  }

  /**
   * The nodes for an insert. The first insert takes the clone. Another insert of the same output,
   * such as a `const` of a template with no scope that two inserts show, gets a copy, since a node
   * is in one place only.
   */
  take(): DocumentFragment {
    if (!this.taken) {
      this.taken = [...this.n.childNodes];
      return this.n;
    }
    const copy = document.createDocumentFragment();
    for (const node of this.taken) {
      copy.append(node.cloneNode(true));
    }
    return copy;
  }
}

/** Gives the output of a template that cloned its markup. See `RawNodes`. */
export function rawNodes(fragment: DocumentFragment, scope?: ScopeId): RawNodes {
  // The nodes at the top of the clone find the scope, when a replace destroys the scopes in them.
  const owner = scope === undefined ? undefined : scopes.get(scope);
  if (owner) {
    for (const node of fragment.childNodes) {
      templateNodes.set(node, owner);
    }
  }
  return new RawNodes(fragment, scope);
}

// Rendering on the client

/**
 * Renders a value inserted in markup, as nodes where it has them: children, a template and the
 * clone of a template are not HTML. Children render here, at `scope`, for their contexts.
 */
export function insertOut(
  value: unknown,
  scope?: Scope | ScopeId,
  near?: Node,
): string | DocumentFragment {
  // The calls of templates in a list render each.
  if (HAS_TEMPLATES && Array.isArray(value)) {
    const parts: (string | DocumentFragment)[] = [];
    let nodes = false;
    for (const item of value) {
      const out = insertOut(item, scope, near);
      nodes ||= typeof out !== 'string';
      parts.push(out);
    }
    if (!nodes) {
      return parts.join('');
    }
    const fragment = document.createDocumentFragment();
    for (const part of parts) {
      if (typeof part === 'string') {
        // HTML next to nodes, which the insert of the clone indexes.
        markCloned();
        fragment.append(parseHTML(part, near));
      } else {
        fragment.append(part);
      }
    }
    return fragment;
  }
  linkCalls(value, scope);
  if (HAS_TEMPLATES && value instanceof RawNodes) {
    return value.take();
  }
  if (!((HAS_CHILDREN || HAS_TEMPLATES) && value instanceof Children)) {
    return insertValue(value);
  }
  return value.render(resolveScope(scope));
}

/**
 * Renders a value inserted in the HTML of a body, which holds a place for nodes that the parse
 * of the HTML fills.
 */
export function insert(value: unknown, _ctx?: unknown, scope?: Scope | ScopeId): string {
  // The text of a list stays in the HTML, so its parse gives it its context, and each node holds
  // a place.
  if (HAS_TEMPLATES && Array.isArray(value)) {
    let all = '';
    for (const item of value) {
      all += insert(item, undefined, scope);
    }
    return all;
  }
  const out = insertOut(value, scope);
  if (HAS_CLIENT_HTML) {
    return holdPlace(out);
  }
  if (typeof out !== 'string') {
    // The feature test found no HTML body here, so nothing parses a place for these nodes.
    throw new Error('brumate: a body that builds HTML inserted nodes, and clientHTML is off');
  }
  return out;
}

/**
 * Links the scope of each template whose output a value holds to `at`, the scope where it is
 * inserted, so an error in the template goes to a `#try` there.
 */
export function linkCalls(value: unknown, at: Scope | ScopeId | undefined): void {
  if (Array.isArray(value)) {
    for (const item of value) {
      linkCalls(item, at);
    }
    return;
  }
  const id = value instanceof RawNodes || isRaw(value) ? value.s : undefined;
  const scope = id === undefined ? undefined : scopes.get(id);
  if (scope && at !== undefined) {
    scope.l = resolveScope(at);
  }
}

/**
 * Children of a component that the client renders. They render where the
 * component inserts them, so they read the contexts that it provides. `from`
 * is the scope of the markup that wrote them.
 */
export class Children {
  private given: Scope | ScopeId | undefined;
  private html: (at?: Scope) => string | DocumentFragment;

  /**
   * `html` reads the values of the render that wrote the children. `again` is their export, which
   * reads the state of that scope, for an insert after that render, when values can have changed.
   */
  constructor(
    from: Scope | ScopeId | undefined,
    html: (at?: Scope) => string | DocumentFragment,
    again?: (from: Scope) => string | DocumentFragment,
  ) {
    this.given = from;
    this.html = html;
    if (again) {
      // Until the render ends, its scopes do not have their state yet.
      queueMicrotask(() => {
        this.html = () => again(this.from!);
      });
    }
  }

  /** The scope that the children were written in, found when they render. */
  protected get from(): Scope | undefined {
    const scope = resolveScope(this.given);
    if (scope) {
      this.given = scope;
    }
    return scope;
  }

  render(at: Scope | undefined): string | DocumentFragment {
    if (!at) {
      return this.html();
    }
    // Children that a component passes on render where the component that gets them inserts
    // them, so they find their contexts there too.
    let target = at;
    for (let index = insertedChildren.length - 1; index >= 0; index--) {
      if (insertedChildren[index]!.from === at) {
        target = insertedChildren[index]!.at;
        // A block in these children finds the component that holds them by this.
        at.f = target;
        break;
      }
    }
    const entry = { from: this.from, at: target };
    insertedChildren.push(entry);
    try {
      return this.html(target);
    } finally {
      insertedChildren.splice(insertedChildren.indexOf(entry), 1);
    }
  }
}

/** A call of a `#template` of another component, which an insert can update in place. */
export class TemplateCall extends Children {
  readonly ref: string;
  /** The scope of the component that wrote the template. */
  readonly owner: Scope | undefined;
  readonly args: unknown[];

  constructor(
    ref: string,
    owner: Scope | undefined,
    args: unknown[],
    html: (at?: Scope) => string | DocumentFragment,
  ) {
    super(owner, html);
    this.ref = ref;
    this.owner = owner;
    this.args = args;
  }
}

/**
 * Children that the server rendered, which the browser renders with their own export each time
 * a component inserts them, so each insert makes new scopes, as the body of a block does. The
 * code of the export loads before the code that can insert them runs. See `childrenReady`.
 */
export class RenderedChildren extends Children {
  readonly ref: string;
  /** The scope and the anchor of the insert where the server rendered them, if it did. */
  readonly at: ScopeId | undefined;
  readonly anchor: number | undefined;
  private code: Handler | undefined;
  private loading: Promise<void> | undefined;

  constructor(scope: ScopeId, ref: string, at?: ScopeId, anchor?: number) {
    // The export returns HTML, as the render of a block does.
    super(scope, () => {
      const out = this.code!(this.from);
      return out instanceof DocumentFragment ? out : String(out);
    });
    this.ref = ref;
    this.at = at;
    this.anchor = anchor;
  }

  override render(at: Scope | undefined): string | DocumentFragment {
    if (this.code && this.from) {
      return super.render(at);
    }
    // An insert that ran before the code, such as an update that a parent ran at once, or before
    // the state of its scope, such as markup of a page that navigation is still reading. A marker
    // holds the place, and the children render there once both are ready, where they were
    // inserted, so they read the contexts there.
    const marker = `C${(nextChildren += 1)}`;
    // An arrow: it reads `this` and `super` of the class.
    const fill = (tries: number): void => {
      const node = findMarker(marker);
      if (!node) {
        return;
      }
      if (!this.from) {
        if (tries > 0) {
          setTimeout(() => fill(tries - 1), 0);
        }
        return;
      }
      insertHTML(
        node,
        updating(() => super.render(at)),
      );
      node.remove();
    };
    void this.load().then(() => fill(100));
    return `<!--${marker}-->`;
  }

  get loaded(): boolean {
    return this.code !== undefined;
  }

  load(): Promise<void> {
    this.loading ??= resolve(this.ref).then((handler) => {
      this.code = handler;
    });
    return this.loading;
  }
}

/** The count of the markers of children that wait for their code. */
let nextChildren = 0;

/** The comment of a marker, such as of children that wait for their code. */
function findMarker(data: string): Comment | undefined {
  const walker = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if ((node as Comment).data === data) {
      return node as Comment;
    }
  }
  return undefined;
}

/**
 * Loads the code of the children that the scope, or a component around it, holds, so code that
 * runs in the scope can insert them at once. Undefined when there is nothing to load.
 */
export function childrenReady(scope: Scope | undefined): Promise<unknown> | undefined {
  if (!HAS_CHILDREN) {
    return undefined;
  }
  const waiting: Promise<void>[] = [];
  const seen = new Set<Scope>();
  for (let current = scope; current && !seen.has(current); current = current.p ?? current.o) {
    seen.add(current);
    for (const value of current.s) {
      if (value instanceof RenderedChildren && !value.loaded) {
        waiting.push(value.load());
      }
    }
  }
  return waiting.length > 0 ? Promise.allSettled(waiting) : undefined;
}

/** The children of a component that the client renders. See `Children`. */
export function children(
  from: Scope | ScopeId | undefined,
  html: () => string | DocumentFragment,
  again?: (from: Scope) => string | DocumentFragment,
): Children {
  return new Children(from, html, again);
}
