import { children } from './oxc.ts';
import type { oxc } from './oxc.ts';
import type { Block, Markup } from './ast.ts';
import { forEachNode } from './ast.ts';
import { isPlainType, isWithin, lookup } from './model.ts';
import type {
  Declaration,
  DeclarationKind,
  Diagnostic,
  Reference,
  Scope,
  SemanticModel,
  Site,
} from './model.ts';

/** @internal */
export type GraphNode =
  | { kind: 'source'; declaration: Declaration }
  | { kind: 'memo'; declaration: Declaration; site: Site }
  | { kind: 'binding'; site: Site }
  | { kind: 'block'; site: Site; block: Block }
  | { kind: 'effect'; site: Site };

/** @internal */
export interface Edge {
  from: GraphNode;
  to: GraphNode;
}

export interface Graph {
  model: SemanticModel;
  nodes: GraphNode[];
  edges: Edge[];
  /** Nodes whose value can change on the client. */
  live: Set<GraphNode>;
  /** Sites whose code can run on the client. */
  reached: Set<Site>;
  /** Body and template scopes that the client may create. */
  created: Set<Scope>;
  /** Memos that no browser code reads, which the browser does not declare or compute. */
  unread: Set<Declaration>;
  diagnostics: Diagnostic[];
}

/** Memos that a server function refreshes are live, so they have client code. */
function isMemoKind(kind: DeclarationKind): boolean {
  return kind === 'memo' || kind === 'async-memo';
}

const SOURCE_KINDS = new Set<DeclarationKind>([
  'context',
  'signal',
  'action',
  'prop',
  'props-rest',
  'item',
  'index',
  'error',
  'template-param',
]);

/** True if the read is inside the compute of one of the memos; a read in its inner function counts. */
function isReadIn(read: Reference, memos: Set<Declaration>): boolean {
  const site = read.site;
  return site.kind === 'memo' && site.declaration !== undefined && memos.has(site.declaration);
}

/**
 * Finds the memos that no browser code reads: no read at all, or reads only in the compute of
 * other such memos. The server computes a memo when something reads it, so the browser does not
 * compute these either. A memo that is awaited where it is declared, a debounced or throttled
 * value, an optimistic value, a search parameter, a bound value and a ref target stay.
 */
function findUnread(model: SemanticModel): Set<Declaration> {
  const unread = new Set<Declaration>();
  const candidates: Declaration[] = [];
  for (const declaration of model.declarations) {
    if (
      isMemoKind(declaration.kind) &&
      declaration.site?.kind === 'memo' &&
      !declaration.awaited &&
      !declaration.timing &&
      !declaration.optimistic &&
      !declaration.writable &&
      !declaration.searchParam &&
      !declaration.bound &&
      declaration.refs.length === 0 &&
      declaration.writes.length === 0
    ) {
      candidates.push(declaration);
    }
  }
  // A memo that only an unread memo reads is unread too, so repeat until nothing changes.
  for (let changed = true; changed;) {
    changed = false;
    for (const declaration of candidates) {
      if (unread.has(declaration)) {
        continue;
      }
      let read = false;
      for (const item of declaration.reads) {
        if (!isReadIn(item, unread)) {
          read = true;
          break;
        }
      }
      if (!read) {
        unread.add(declaration);
        changed = true;
      }
    }
  }
  return unread;
}

/** @internal */
export interface GraphOptions {
  /**
   * The props that a parent can change on the client. `*` means every prop.
   * Without it, every prop can change, as when a file is compiled alone.
   */
  liveProps?: Set<string>;
}

/** True if a prop or the rest of the props can change on the client. */
function isLiveProp(declaration: Declaration, liveProps: Set<string> | undefined): boolean {
  if (!liveProps || liveProps.has('*')) {
    return true;
  }
  if (declaration.kind === 'props-rest') {
    // The rest changes when a prop that is not destructured by name changes.
    const named = new Set<string>();
    for (const item of declaration.scope.declarations.values()) {
      if (item.propKey) {
        named.add(item.propKey);
      }
    }
    for (const key of liveProps) {
      if (!named.has(key)) {
        return true;
      }
    }
    return false;
  }
  if (declaration.propKey === undefined) {
    // The props object, or a computed key.
    return liveProps.size > 0;
  }
  return (
    liveProps.has(declaration.propKey) || (liveProps.has('~') && declaration.propKey !== 'children')
  );
}

/** True if any of the sites was reached. */
function anyReached(items: { site: Site }[], reached: Set<Site>): boolean {
  for (const item of items) {
    if (reached.has(item.site)) {
      return true;
    }
  }
  return false;
}

/** True if any of the items is in the set. */
function anyIn<T>(items: Iterable<T>, set: Set<T>): boolean {
  for (const item of items) {
    if (set.has(item)) {
      return true;
    }
  }
  return false;
}

/** True if a function that the declaration calls asks the client to load again. */
function callsRefreshed(declaration: Declaration): boolean {
  for (const callee of declaration.site?.calls ?? []) {
    if (callee.refreshed) {
      return true;
    }
  }
  return false;
}

/**
 * True for a `$searchParam` that the browser can change without a request: the URL is the source
 * when the page loads, and the history writes it. One with `server: true` navigates instead. A spread in the options may hold `server`, and
 * such a signal stays live, which costs a slot and breaks nothing.
 */
function followsUrl(declaration: Declaration): boolean {
  const options = declaration.searchParam?.arguments[1];
  if (!declaration.searchParam) {
    return false;
  }
  if (options?.type !== 'ObjectExpression') {
    return true;
  }
  for (const property of options.properties) {
    if (
      property.type === 'Property' &&
      property.key.type === 'Identifier' &&
      property.key.name === 'server'
    ) {
      return false;
    }
  }
  return true;
}

/** True if the declaration is referenced from one of the scopes. */
function hasRefIn(declaration: Declaration, scopes: Set<Scope>): boolean {
  for (const ref of declaration.refs) {
    if (scopes.has(ref.scope)) {
      return true;
    }
  }
  return false;
}

/** Finds the scope of the body of a block. */
function findBodyScope(model: SemanticModel, block: Block & { kind: 'try' }): Scope | undefined {
  for (const scope of model.scopes) {
    if (scope.block === block && scope.body === block.body) {
      return scope;
    }
  }
  return undefined;
}

/** True if client code reads the `reset` function of a `#try` block. */
export function resetUsed(model: SemanticModel, block: Block, reached: Set<Site>): boolean {
  for (const declaration of model.declarations) {
    if (
      declaration.kind === 'reset' &&
      declaration.block === block &&
      anyReached(declaration.reads, reached)
    ) {
      return true;
    }
  }
  return false;
}

/** Sites whose code runs in the browser after the page renders, and can throw there. */
const CLIENT_CODE = new Set(['event', 'effect', 'client']);

/** True if one of the markup nodes holds a component or a dynamic tag, whose code this file cannot see. */
function holdsComponent(nodes: Markup[]): boolean {
  let found = false;
  forEachNode(nodes, (node) => {
    found ||= node.kind === 'component' || node.kind === 'dynamic';
  });
  return found;
}

/** True if `scope` is inside one of `ancestors`. */
function isWithinAny(scope: Scope, ancestors: Scope[]): boolean {
  for (const ancestor of ancestors) {
    if (isWithin(scope, ancestor)) {
      return true;
    }
  }
  return false;
}

/**
 * The scopes of the templates declared outside the body of a `#try` that are
 * called in it, in another such template, or in a function that one of them
 * calls. A template's scope links to where it is called at runtime, so the
 * `#try` catches the errors of these calls.
 */
function calledTemplates(model: SemanticModel, block: Block & { kind: 'try' }): Scope[] {
  const body = findBodyScope(model, block);
  if (body === undefined) {
    return [];
  }
  const inside = [body];
  const found: Scope[] = [];
  // The functions and templates that the body calls, also through each other.
  const called = new Set<Declaration>();
  let added = true;
  while (added) {
    added = false;
    for (const site of model.sites) {
      if (
        !isWithinAny(site.scope, inside) &&
        (site.declaration === undefined || !called.has(site.declaration))
      ) {
        continue;
      }
      for (const declaration of site.calls) {
        if (
          (declaration.kind === 'function' || declaration.kind === 'template') &&
          !called.has(declaration)
        ) {
          called.add(declaration);
          added = true;
        }
      }
    }
    for (const scope of model.scopes) {
      if (scope.kind !== 'template' || isWithinAny(scope, inside)) {
        continue;
      }
      const declaration = lookup(scope.parent!, scope.template!.name);
      if (declaration && called.has(declaration)) {
        inside.push(scope);
        found.push(scope);
        added = true;
      }
    }
  }
  return found;
}

/**
 * True if the body of a `#try` holds code that runs in the browser: a
 * handler, an effect, a `$client` callback, a memo that loads, or a read of a
 * memo, which throws when the memo holds an error. An error in it renders
 * the `#catch` body in the browser, so both bodies ship. A component in the
 * body counts too, since its code can be any of these.
 */
export function tryCatchesClient(model: SemanticModel, block: Block & { kind: 'try' }): boolean {
  const body = findBodyScope(model, block);
  if (body === undefined) {
    return false;
  }
  // The templates that render in the body count as part of it.
  const inside = [body, ...calledTemplates(model, block)];
  if (holdsComponent(block.body.children)) {
    return true;
  }
  for (const scope of model.scopes) {
    if (
      scope.template &&
      isWithinAny(scope, inside) &&
      holdsComponent(scope.template.body.children)
    ) {
      return true;
    }
  }
  for (const site of model.sites) {
    if (
      (CLIENT_CODE.has(site.kind) ||
        (site.kind === 'memo' && site.declaration?.kind === 'async-memo')) &&
      isWithinAny(site.scope, inside)
    ) {
      return true;
    }
  }
  // An insert that reads a value which can hold a call of a `#template` can show a call that
  // throws when the value changes: the update of the template's scope then fails into this `#try`.
  // The call is made in this file or in the file of a parent that passes it, so a value that only
  // holds strings, numbers or booleans does not count.
  for (const declaration of model.declarations) {
    if (!canHoldTemplateCall(declaration)) {
      continue;
    }
    for (const read of declaration.reads) {
      if (read.site.kind !== 'insert' || !isWithinAny(read.site.scope, inside)) {
        continue;
      }
      // A member of a prop that the file types as a plain value cannot hold a call.
      for (const path of shownPaths(read.site.node, read.range.start)) {
        if (path.length === 0 || !plainMember(declaration.propType, path)) {
          return true;
        }
      }
    }
  }
  // A binding that calls a function throws when a write changes a value that it reads. The
  // value can be a plain one, such as a number.
  for (const declaration of model.declarations) {
    if (!canChange(declaration)) {
      continue;
    }
    for (const read of declaration.reads) {
      if (
        (read.site.kind === 'insert' || read.site.kind === 'attribute') &&
        !read.inFunction &&
        isWithinAny(read.site.scope, inside) &&
        holdsCall(read.site.node)
      ) {
        return true;
      }
    }
  }
  // A memo that threw holds its error, so each read of it throws.
  for (const declaration of model.declarations) {
    if (isMemoKind(declaration.kind) || declaration.moduleMemo) {
      for (const read of declaration.reads) {
        if (isWithinAny(read.site.scope, inside)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * True for a value that a write of this file's code changes in the browser: a signal, a module
 * signal, a store or a `let`. A prop changes only when a parent passes a new value, which a
 * binding that calls a function does not count as client code.
 */
function canChange(declaration: Declaration): boolean {
  return (
    declaration.kind === 'signal' ||
    declaration.kind === 'let' ||
    declaration.moduleSignal === true ||
    declaration.store !== undefined
  );
}

/** True if the code of a binding calls a function when it runs, outside a function it holds. */
function holdsCall(node: oxc.Node): boolean {
  if (
    node.type === 'CallExpression' ||
    node.type === 'NewExpression' ||
    node.type === 'TaggedTemplateExpression'
  ) {
    return true;
  }
  // A function that the binding holds does not run with it.
  if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') {
    return false;
  }
  for (const [, child] of children(node)) {
    if (holdsCall(child)) {
      return true;
    }
  }
  return false;
}

/**
 * True for a value that changes and can hold a call of a `#template`: a prop, a signal, a store
 * or a context value, and a parameter of a template. See `Declaration.plain`.
 */
function canHoldTemplateCall(declaration: Declaration): boolean {
  // The children of a component are markup of its parent, which holds their calls.
  if (declaration.plain || (declaration.kind === 'prop' && declaration.propKey === 'children')) {
    return false;
  }
  return (
    declaration.kind === 'prop' ||
    declaration.kind === 'props-rest' ||
    declaration.kind === 'signal' ||
    declaration.kind === 'let' ||
    declaration.kind === 'template-param' ||
    declaration.moduleSignal === true ||
    declaration.store !== undefined
  );
}

/**
 * The member paths by which an insert can show the value read at `start`: `[]` for the name
 * itself, `['name']` for `{user.name}` and `['[]']` for `{items[0]}`. A read that only goes into a
 * call, an operator or a template string is used up there, and shows nothing, so it has no path.
 */
function shownPaths(node: oxc.Node, start: number, suffix: string[] = [], out: string[][] = []) {
  switch (node.type) {
    case 'Identifier':
      if (node.start === start) {
        out.push(suffix);
      }
      break;
    case 'MemberExpression':
      shownPaths(
        node.object,
        start,
        [
          !node.computed && node.property.type === 'Identifier' ? node.property.name : '[]',
          ...suffix,
        ],
        out,
      );
      break;
    case 'ConditionalExpression':
      shownPaths(node.consequent, start, suffix, out);
      shownPaths(node.alternate, start, suffix, out);
      break;
    case 'LogicalExpression':
      shownPaths(node.left, start, suffix, out);
      shownPaths(node.right, start, suffix, out);
      break;
    case 'ParenthesizedExpression':
    case 'ChainExpression':
    case 'TSNonNullExpression':
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
      shownPaths(node.expression, start, suffix, out);
      break;
    case 'AwaitExpression':
      shownPaths(node.argument, start, suffix, out);
      break;
    case 'ArrayExpression':
      for (const element of node.elements) {
        if (element) {
          shownPaths(
            element.type === 'SpreadElement' ? element.argument : element,
            start,
            suffix,
            out,
          );
        }
      }
      break;
    default:
      break;
  }
  return out;
}

/** The type without `null` and `undefined`, or undefined when it is not one type. */
function withoutNullish(type: oxc.Node): oxc.Node | undefined {
  if (type.type === 'TSParenthesizedType') {
    return withoutNullish(type.typeAnnotation);
  }
  if (type.type !== 'TSUnionType') {
    return type;
  }
  const rest: oxc.Node[] = [];
  for (const member of type.types) {
    if (member.type !== 'TSNullKeyword' && member.type !== 'TSUndefinedKeyword') {
      rest.push(member);
    }
  }
  return rest.length === 1 ? withoutNullish(rest[0]!) : undefined;
}

/**
 * True if a member of a prop, found by `path` in the declared type, holds a plain value, so it
 * cannot be a template call. Only inline object types and array types are followed. A named
 * type, or anything else that the file does not write out, ships.
 */
function plainMember(type: oxc.Node | undefined, path: string[]): boolean {
  let current = type;
  for (const key of path) {
    if (!current) {
      return false;
    }
    if (isPlainType(current)) {
      return true;
    }
    const one = withoutNullish(current);
    if (!one) {
      return false;
    }
    if (key === '[]') {
      if (one.type === 'TSArrayType') {
        current = one.elementType;
      } else if (
        one.type === 'TSTypeReference' &&
        one.typeName.type === 'Identifier' &&
        (one.typeName.name === 'Array' || one.typeName.name === 'ReadonlyArray') &&
        one.typeArguments?.params.length === 1
      ) {
        current = one.typeArguments.params[0];
      } else {
        return false;
      }
    } else if (one.type === 'TSTypeLiteral') {
      current = undefined;
      for (const member of one.members) {
        if (
          member.type === 'TSPropertySignature' &&
          !member.computed &&
          member.key.type === 'Identifier' &&
          member.key.name === key
        ) {
          current = member.typeAnnotation?.typeAnnotation;
        }
      }
    } else {
      return false;
    }
  }
  return current !== undefined && isPlainType(current);
}

/** True if the expression of a site is a prop that is typed as a promise, such as `$memo(user)`. */
function isPropValue(site: Site | undefined): boolean {
  let node = site?.node;
  while (node?.type === 'ParenthesizedExpression') {
    node = node.expression;
  }
  if (node?.type !== 'Identifier') {
    return false;
  }
  const declaration = lookup(site!.scope, node.name);
  return declaration?.kind === 'prop' && declaration.promise === true;
}

/** True if a site's expression is a function, such as a function passed as a prop. */
/** True for a site whose value is a `#template`, such as the prop `item=option`. */
export function isTemplateValue(site: Site): boolean {
  return site.node.type === 'Identifier' && lookup(site.scope, site.node.name)?.kind === 'template';
}

// True if the site, or a function it calls outside `$untrack`, writes a value or calls code
// that the compiler cannot see: a handler, not a derivation.
function writes(site: Site, seen = new Set<Site>()): boolean {
  if (seen.has(site)) {
    return false;
  }
  seen.add(site);
  if (site.opaqueCalls) {
    return true;
  }
  for (const write of site.writes) {
    if (write.tracked) {
      return true;
    }
  }
  for (const callee of site.trackedCalls) {
    if (callee.site && writes(callee.site, seen)) {
      return true;
    }
  }
  return false;
}

/** True for a function prop of a component that only reads values and is not an event. */
function isDerivation(site: Site): boolean {
  const owner = site.owner;
  if (owner?.kind !== 'component' || writes(site)) {
    return false;
  }
  // The parser gives `onClick=…` and the like the kind `event`: those are handlers, which call
  // code that the compiler cannot see.
  for (const attribute of owner.attributes) {
    if (attribute.kind === 'value' && attribute.value.ast === site.node) {
      return true;
    }
  }
  return false;
}

export function isFunctionValue(site: Site): boolean {
  let node: oxc.Node = site.node;
  // A wrapper of `brumate/events`, such as `prevent(save)`, returns the handler that it wraps.
  for (;;) {
    while (node.type === 'ParenthesizedExpression') {
      node = node.expression;
    }
    if (
      node.type === 'CallExpression' &&
      node.callee.type === 'Identifier' &&
      node.callee.name === '$untrack' &&
      !lookup(site.scope, node.callee.name) &&
      node.arguments[0]
    ) {
      // `$untrack(fn)` marks the prop as fixed and still passes the function.
      node = node.arguments[0];
      continue;
    }
    if (
      node.type !== 'CallExpression' ||
      node.callee.type !== 'Identifier' ||
      lookup(site.scope, node.callee.name)?.imported?.source !== 'brumate/events' ||
      !node.arguments[0]
    ) {
      break;
    }
    node = node.arguments[0];
  }
  if (node.type === 'ArrowFunctionExpression' || node.type === 'FunctionExpression') {
    return true;
  }
  if (node.type === 'Identifier') {
    const declaration = lookup(site.scope, node.name);
    const kind = declaration?.kind;
    // A template passed as a prop renders in the browser too, such as in a list that changes.
    // An import is a function when its module exports one.
    return (
      kind === 'function' ||
      kind === 'server-function' ||
      kind === 'template' ||
      (kind === 'import' && declaration?.callable === true)
    );
  }
  return false;
}

/** @internal */
export function buildGraph(model: SemanticModel, options: GraphOptions = {}): Graph {
  const nodes: GraphNode[] = [];
  const edges: Edge[] = [];
  const declarationNodes = new Map<Declaration, GraphNode>();
  const siteNodes = new Map<Site, GraphNode>();
  const incoming = new Map<GraphNode, GraphNode[]>();
  const diagnostics: Diagnostic[] = [];

  function addNode(node: GraphNode): GraphNode {
    nodes.push(node);
    incoming.set(node, []);
    return node;
  }
  function addEdge(from: GraphNode, to: GraphNode): void {
    if (!incoming.get(to)!.includes(from)) {
      edges.push({ from, to });
      incoming.get(to)!.push(from);
    }
  }

  for (const declaration of model.declarations) {
    if (SOURCE_KINDS.has(declaration.kind)) {
      declarationNodes.set(declaration, addNode({ kind: 'source', declaration }));
    }
  }
  for (const site of model.sites) {
    let node: GraphNode | undefined;
    switch (site.kind) {
      case 'memo':
        node = addNode({ kind: 'memo', declaration: site.declaration!, site });
        declarationNodes.set(site.declaration!, node);
        break;
      case 'insert':
      case 'attribute':
      case 'prop':
      case 'tag':
      case 'spread':
      case 'style':
      case 'provide':
      case 'title':
        node = addNode({ kind: 'binding', site });
        break;
      case 'block':
        node = addNode({ kind: 'block', site, block: site.block! });
        break;
      case 'effect':
        node = addNode({ kind: 'effect', site });
        break;
      default:
        break;
    }
    if (node) {
      siteNodes.set(site, node);
    }
  }

  // The values that a site depends on, through the functions it calls.
  function dependencies(site: Site, seen = new Set<Site>()): Declaration[] {
    if (seen.has(site)) {
      return [];
    }
    seen.add(site);
    const result: Declaration[] = [];
    // A context value is read once. What a function in it reads is read when the function runs,
    // so only the reads outside a function count, and the calls of the value do not.
    const provided = site.kind === 'provide' && !site.store;
    for (const read of site.reads) {
      if (
        read.tracked &&
        !(provided && read.inFunction) &&
        declarationNodes.has(read.declaration)
      ) {
        result.push(read.declaration);
      }
    }
    if (provided) {
      return result;
    }
    // A call inside `$untrack` reads its values without depending on them.
    for (const callee of site.trackedCalls) {
      if (callee.kind === 'function' && callee.site) {
        result.push(...dependencies(callee.site, seen));
      }
    }
    return result;
  }

  for (const [site, node] of siteNodes) {
    // A function prop is a fixed reference to a handler, which reads current values when it runs.
    // One that only reads is a derivation: the child can call it in a memo, in markup or in an
    // effect, so the prop counts as changed when the values it reads change.
    if (site.kind === 'prop' && isFunctionValue(site) && !isDerivation(site)) {
      continue;
    }
    for (const declaration of dependencies(site)) {
      addEdge(declarationNodes.get(declaration)!, node);
    }
  }
  // Loop variables change with the list.
  for (const [site, node] of siteNodes) {
    const block = site.block;
    if (site.kind !== 'block' || !block || (block.kind !== 'for' && block.kind !== 'repeat')) {
      continue;
    }
    if (site.label === 'for key') {
      continue;
    }
    for (const declaration of model.declarations) {
      if (
        declaration.block === block &&
        (declaration.kind === 'item' || declaration.kind === 'index')
      ) {
        addEdge(node, declarationNodes.get(declaration)!);
      }
    }
  }

  const headers = new Map<Block, GraphNode[]>();
  for (const [site, node] of siteNodes) {
    if (site.kind === 'block' && site.block && site.label !== 'for key') {
      const list = headers.get(site.block) ?? [];
      list.push(node);
      headers.set(site.block, list);
    }
  }

  const live = new Set<GraphNode>();
  const reached = new Set<Site>();
  const created = new Set<Scope>();
  const unread = findUnread(model);

  function reach(site: Site): void {
    if (reached.has(site)) {
      return;
    }
    reached.add(site);
    for (const callee of site.calls) {
      if (callee.site) {
        reach(callee.site);
      }
    }
  }

  for (let changed = true; changed;) {
    changed = false;
    const before = live.size + reached.size + created.size;

    // Scopes that the client creates.
    for (const scope of model.scopes) {
      if (created.has(scope)) {
        continue;
      }
      const block = scope.block;
      const parentCreated = scope.parent !== undefined && created.has(scope.parent);
      const blockLive =
        scope.kind === 'body' &&
        block !== undefined &&
        // The client renders the body of a `#client` block. The server renders its fallback.
        ((block.kind === 'client' && scope.body === block.body) ||
          // A portal into a target renders on the client, where the target is.
          (block.kind === 'portal' && block.target !== undefined) ||
          // The browser renders the items of a windowed list as they come into view.
          (block.kind === 'for' && block.window !== undefined && scope.body === block.body) ||
          // Client code can call `reset` to render a `#try` body again, and an error in the
          // client code of the body renders the `#catch` body.
          (block.kind === 'try' &&
            (resetUsed(model, block, reached) || tryCatchesClient(model, block))) ||
          anyIn(headers.get(block) ?? [], live) ||
          (block.kind === 'try' && scope.body === block.fallback && tryChanges(block)));
      const templateUsed = scope.kind === 'template' && templateCallChanges(scope);
      if (parentCreated || blockLive || templateUsed) {
        created.add(scope);
      }
    }

    // Code that runs on the client.
    for (const site of model.sites) {
      const isRoot =
        site.kind === 'event' ||
        site.kind === 'client' ||
        (site.kind === 'prop' && isFunctionValue(site)) ||
        // The window of a windowed list reads its list, its key and its height in the browser.
        (site.kind === 'block' && site.block?.kind === 'for' && site.block.window !== undefined) ||
        (site.kind === 'effect' && live.has(siteNodes.get(site)!)) ||
        created.has(site.scope);
      if (isRoot && !(site.kind === 'memo' && unread.has(site.declaration!))) {
        reach(site);
      }
    }

    // Values that change on the client.
    for (const [declaration, node] of declarationNodes) {
      if (live.has(node)) {
        continue;
      }
      const isLive =
        ((declaration.kind === 'prop' || declaration.kind === 'props-rest') &&
          isLiveProp(declaration, options.liveProps)) ||
        // A prop of `let` that client code writes, also when every parent passes a constant.
        (declaration.kind === 'prop' &&
          declaration.writable === true &&
          anyReached(declaration.writes, reached)) ||
        // The runtime changes `$route` and `$navigation`, and a store writes the slot of `$store`.
        // The value of `$getContext` is read once.
        (declaration.kind === 'context' && !declaration.contextSource) ||
        // A form writes the result of its server function.
        declaration.kind === 'action' ||
        // A server function can ask the client to load the memo again.
        (isMemoKind(declaration.kind) && callsRefreshed(declaration)) ||
        // A memo of a prop, which can be a promise: its value arrives later, also in a component
        // that the browser renders.
        (declaration.kind === 'memo' && isPropValue(declaration.site)) ||
        // Handlers write an optimistic value.
        (declaration.optimistic !== undefined && anyReached(declaration.writes, reached)) ||
        (declaration.kind === 'signal' &&
          (anyReached(declaration.writes, reached) ||
            hasRefIn(declaration, created) ||
            followsUrl(declaration))) ||
        (declaration.kind === 'error' &&
          declaration.block?.kind === 'try' &&
          tryChanges(declaration.block)) ||
        // A child or an element writes it through `$bind`.
        declaration.bound === true ||
        (declaration.kind === 'template-param' && templateCallChanges(declaration.scope));
      if (isLive) {
        live.add(node);
      }
    }
    for (let propagated = true; propagated;) {
      propagated = false;
      for (const node of nodes) {
        if (!live.has(node) && anyIn(incoming.get(node)!, live)) {
          live.add(node);
          propagated = true;
        }
      }
    }

    // The browser does not compute an unread memo, so it never changes there.
    for (const declaration of unread) {
      live.delete(declarationNodes.get(declaration)!);
    }

    if (live.size + reached.size + created.size !== before) {
      changed = true;
    }
  }

  // A template's arguments change when a call to it changes or runs on the client.
  function templateCallChanges(scope: Scope): boolean {
    const template = scope.template && lookup(scope.parent!, scope.template.name);
    for (const site of model.sites) {
      if (!template || !site.calls.has(template)) {
        continue;
      }
      const node = siteNodes.get(site);
      if (reached.has(site) || (node !== undefined && live.has(node))) {
        return true;
      }
    }
    return false;
  }

  // A #try can fail on the client only if its body changes there.
  function tryChanges(block: Block & { kind: 'try' }): boolean {
    const body = findBodyScope(model, block);
    if (!body) {
      return false;
    }
    for (const [site, node] of siteNodes) {
      if (live.has(node) && isWithin(site.scope, body)) {
        return true;
      }
    }
    for (const scope of model.scopes) {
      if (created.has(scope) && isWithin(scope, body)) {
        return true;
      }
    }
    return false;
  }

  for (const [site, node] of siteNodes) {
    if (site.kind === 'effect' && !live.has(node)) {
      diagnostics.push({
        severity: 'warning',
        message: 'This $effect reads no value that changes on the client, so it never runs',
        range: site.range,
      });
    }
  }

  // The server renders a `#defer` body again in a request of its own, with the rest of the page,
  // so the block must be in markup that the server renders. The browser renders `#client` bodies.
  for (const scope of model.scopes) {
    const block = scope.block;
    if (block?.kind !== 'defer' || scope.body !== block.body) {
      continue;
    }
    let message: string | undefined;
    for (let outer = scope.parent; outer && !message; outer = outer.parent) {
      const around = outer.block;
      if (around?.kind === 'client' && outer.body === around.body) {
        message = '#defer cannot be inside a #client body';
      } else if (created.has(outer)) {
        message = '#defer cannot be in markup that the browser renders';
      }
    }
    if (message) {
      diagnostics.push({
        severity: 'error',
        message,
        range: { start: block.start, end: block.start + '#defer'.length },
      });
    }
  }

  return { model, nodes, edges, live, reached, created, unread, diagnostics };
}
