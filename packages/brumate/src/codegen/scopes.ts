import type { Block, ElementNode, InsertNode, Markup } from '../ast.ts';
import type { Declaration, Reference, Scope, Site } from '../model.ts';
import { children } from '../oxc.ts';
import type { oxc } from '../oxc.ts';
import { blockBodies } from '../plan.ts';
import { cannotThrow, isPrimitive } from './primitive.ts';
import type { Plan } from '../plan.ts';
import { copy } from '../sourcemap.ts';

/** Returns the nearest scope, from `scope` outwards, that gets an ID at render time. */
export function instanceScope(plan: Plan, scope: Scope): Scope {
  for (let current: Scope | undefined = scope; current; current = current.parent) {
    if (plan.scopes.get(current)?.needsId) {
      return current;
    }
  }
  return plan.graph.model.component;
}

type KeyBlock = Block & { kind: 'key' };

// The lists of `listSentKeys` for each plan, which the server, client and render modules read.
const keyLists = new WeakMap<Plan, Map<Scope, KeyBlock[]>>();

function collectKeys(plan: Plan): Map<Scope, KeyBlock[]> {
  const live = new Set<object>();
  for (const node of plan.graph.nodes) {
    if (node.kind === 'block' && plan.graph.live.has(node)) {
      live.add(node.block);
    }
  }
  const lists = new Map<Scope, KeyBlock[]>();
  for (const [target, scope] of plan.anchorScopes) {
    if (target.kind !== 'key' || !live.has(target)) {
      continue;
    }
    const block = target as KeyBlock;
    const [inner] = block.body.children;
    // The block around a dynamic tag has none, since `retag` reads the element.
    if (inner?.kind === 'dynamic' && inner.keyed) {
      continue;
    }
    const list = lists.get(scope) ?? [];
    list.push(block);
    lists.set(scope, list);
  }
  return lists;
}

/**
 * The live `#key` blocks of a scope whose first update needs the key of the render. The server puts
 * the keys in the page state after the slots, in this order.
 */
export function listSentKeys(plan: Plan, scope: Scope): KeyBlock[] {
  let lists = keyLists.get(plan);
  if (!lists) {
    keyLists.set(plan, (lists = collectKeys(plan)));
  }
  return lists.get(scope) ?? [];
}

/**
 * Returns an expression for the instance of `target`, starting from `base`,
 * an expression for the instance of `from`. Instances link to their parent
 * instance with `p`.
 */
export function scopePath(plan: Plan, base: string, from: Scope, target: Scope): string {
  let expression = base;
  let current = instanceScope(plan, from);
  const goal = instanceScope(plan, target);
  while (current !== goal) {
    if (!current.parent || current.kind === 'component') {
      throw new Error(`Scope ${target.id} does not contain scope ${from.id}`);
    }
    expression += '.p';
    current = instanceScope(plan, current.parent);
  }
  return expression;
}

/**
 * The parameters of a template of the file, and the `[slot, value]` pairs of its arguments, so a
 * call that comes again writes its new arguments into the scope that it rendered. `params` are
 * the parameters as written, `exported` have no default values (the call passes the values with
 * them), and `names` are the arguments when each parameter is a name and one has a default.
 * Nothing if the template has no scope of its own, or a destructured parameter has a default
 * value: it then renders again. An argument that no slot holds is never read in the browser.
 */
export function templateArgs(
  plan: Plan,
  source: string,
  scope: Scope,
): { params: string; exported: string; names?: string[]; pairs: string[] } | undefined {
  const template = scope.template;
  if (!template || !plan.scopes.get(scope)?.needsId) {
    return undefined;
  }
  const first = template.params[0];
  const last = template.params.at(-1);
  const params = first && last ? copy(source, first.start, last.end) : '';
  const exported: string[] = [];
  const names: string[] = [];
  let simple = true;
  let defaults = false;
  for (const param of template.params) {
    const target = param.type === 'AssignmentPattern' ? param.left : param;
    defaults ||= target !== param;
    if (target.type === 'Identifier') {
      names.push(target.name);
    } else {
      simple = false;
    }
    // A default value of a destructured parameter can read what the export does not have.
    if (target.type !== 'Identifier' && hasDefault(target)) {
      return undefined;
    }
    exported.push(copy(source, target.start, target.end));
  }
  const pairs: string[] = [];
  for (const declaration of scope.declarations.values()) {
    if (declaration.kind !== 'template-param') {
      continue;
    }
    const slot = slotIndex(plan, declaration);
    if (slot !== -1) {
      pairs.push(`[${slot}, ${declaration.name}]`);
    }
  }
  return {
    params,
    exported: exported.join(', '),
    names: simple && defaults ? names : undefined,
    pairs,
  };
}

function hasDefault(node: oxc.Node): boolean {
  if (node.type === 'AssignmentPattern') {
    return true;
  }
  for (const [, child] of children(node)) {
    if (hasDefault(child)) {
      return true;
    }
  }
  return false;
}

/** Returns the slot index of a declaration, or -1. */
export function slotIndex(plan: Plan, declaration: Declaration): number {
  return plan.scopes.get(declaration.scope)?.slots.indexOf(declaration) ?? -1;
}

// Sites that do not run while the server renders.
const DEFERRED_SITES = new Set(['function', 'server-function', 'event', 'effect', 'client']);

/**
 * Returns the nearest `#loading` or `#defer` body scope that contains a
 * scope, up to `limit`. Both render after the rest of the page, so the
 * page does not wait for the memos that only they read.
 */
export function loadingBody(scope: Scope, limit?: Scope): Scope | undefined {
  for (
    let current: Scope | undefined = scope;
    current && current !== limit;
    current = current.parent
  ) {
    const block = current.block;
    if ((block?.kind === 'loading' || block?.kind === 'defer') && current.body === block.body) {
      return current;
    }
  }
  return undefined;
}

/** Any memo can hold a promise, because its expression can call code that returns one. */
export function isMemo(declaration: Declaration): boolean {
  return declaration.kind === 'memo' || declaration.kind === 'async-memo';
}

/**
 * True for the header of `#loading (memo)`, which reads whether its memos are pending, not their
 * values, so the render does not wait for them.
 */
export function isLoadingHeader(site: Site): boolean {
  return site.kind === 'block' && site.block?.kind === 'loading';
}

/**
 * The scope whose render waits for a read. A read with `await` inside a
 * `#loading` body makes the render around the block wait, so it counts as
 * a read in the scope that holds the block. Inside a `#defer` body, the
 * request for the body waits, so the read stays where it is. `limit` is
 * the scope of the declaration, which a read inside it never leaves.
 */
function readScope(read: Reference, limit?: Scope): Scope {
  const scope = read.site.scope;
  if (!read.await) {
    return scope;
  }
  const body = loadingBody(scope, limit);
  return body?.block?.kind === 'loading' ? body.parent! : scope;
}

/**
 * Returns the memos that the server awaits where they are declared: those
 * declared with `await $memo(…)`, and those that markup or code outside
 * every `#loading` body reads, with `await` or without. The others are
 * awaited by the `#loading` bodies that read them.
 */
export function blockingMemos(plan: Plan): Set<Declaration> {
  const result = new Set<Declaration>();
  for (const declaration of plan.graph.model.declarations) {
    if (!isMemo(declaration)) {
      continue;
    }
    if (declaration.awaited) {
      result.add(declaration);
      continue;
    }
    for (const read of declaration.reads) {
      if (read.range.start === read.range.end || isLoadingHeader(read.site)) {
        continue;
      }
      const site = read.site;
      // A memo reads another memo when it computes, so it does not need the value where it is declared.
      if (DEFERRED_SITES.has(site.kind) || site.kind === 'memo') {
        continue;
      }
      // Templates can render anywhere, so their reads count as outside.
      let template = false;
      for (let scope: Scope | undefined = site.scope; scope; scope = scope.parent) {
        template ||= scope.kind === 'template';
      }
      if (template || !loadingBody(readScope(read, declaration.scope), declaration.scope)) {
        result.add(declaration);
        break;
      }
    }
  }
  return result;
}

/**
 * Returns the memos that the server waits for where they are declared, but reads where the
 * markup reads them: those without `await`. They hold an error until a read.
 */
export function lazyMemos(blocking: Set<Declaration>, inline: Set<Declaration>): Set<Declaration> {
  const result = new Set<Declaration>();
  for (const declaration of blocking) {
    if (!declaration.awaited && !inline.has(declaration)) {
      result.add(declaration);
    }
  }
  return result;
}

/**
 * Returns the memos that the body of a `#loading` or `#defer` block waits for, which are not
 * plain values. Like `lazyMemos`, they hold their error until a read, so a `#try` inside the
 * body gets it.
 */
export function bodyMemos(
  plan: Plan,
  blocking: Set<Declaration>,
  inline: Set<Declaration>,
): Set<Declaration> {
  const result = new Set<Declaration>();
  for (const scope of plan.bodyScopes.values()) {
    const kind = scope.block?.kind;
    if (kind !== 'loading' && kind !== 'defer') {
      continue;
    }
    for (const declaration of awaitedMemos(plan, scope, blocking)) {
      if (!inline.has(declaration)) {
        result.add(declaration);
      }
    }
  }
  return result;
}

/**
 * Returns the memos that a `#loading` body waits for before it renders:
 * the memos that its markup reads, and the memos that a `#loading` body
 * inside it reads with `await`. Memos that the page or a body around it
 * waits for are left out.
 */
export function awaitedMemos(plan: Plan, body: Scope, blocking: Set<Declaration>): Declaration[] {
  const result = new Set<Declaration>();
  for (const site of plan.graph.model.sites) {
    if (DEFERRED_SITES.has(site.kind)) {
      continue;
    }
    for (const read of site.reads) {
      // Reads that `$isPending` adds for the memos a memo reads have no range, and need no value.
      if (
        read.range.start === read.range.end ||
        isLoadingHeader(site) ||
        loadingBody(readScope(read)) !== body
      ) {
        continue;
      }
      if (isMemo(read.declaration) && !blocking.has(read.declaration)) {
        result.add(read.declaration);
      }
    }
  }
  const outer = body.parent && loadingBody(body.parent);
  if (outer) {
    for (const declaration of awaitedMemos(plan, outer, blocking)) {
      result.delete(declaration);
    }
  }
  return [...result];
}

/** Returns the site that holds a node. */
function findSite(plan: Plan, node: oxc.Node): Site | undefined {
  for (const item of plan.graph.model.sites) {
    if (item.node === node) {
      return item;
    }
  }
  return undefined;
}

/** Global functions whose result is never a promise. */
const PLAIN_FUNCTIONS = new Set([
  'Boolean',
  'Number',
  'String',
  'decodeURIComponent',
  'encodeURIComponent',
  'parseFloat',
  'parseInt',
]);

/** Methods of strings, numbers and arrays whose result is never a promise. */
const PLAIN_METHODS = new Set([
  'concat',
  'endsWith',
  'filter',
  'includes',
  'indexOf',
  'join',
  'map',
  'padEnd',
  'padStart',
  'repeat',
  'replace',
  'replaceAll',
  'slice',
  'split',
  'startsWith',
  'toFixed',
  'toLocaleString',
  'toLowerCase',
  'toString',
  'toUpperCase',
  'trim',
  'trimEnd',
  'trimStart',
]);

/**
 * True if a value of markup calls code that can read a memo that is still loading: a function
 * prop, or a function of the component that reads a memo, also through the functions it calls. The
 * browser render waits for the memo, as an update does.
 */
export function callsPending(site: Site | undefined): boolean {
  if (!site) {
    return false;
  }
  if (site.opaqueCalls) {
    return true;
  }
  const seen = new Set<Site>();
  function reads(from: Site): boolean {
    if (seen.has(from)) {
      return false;
    }
    seen.add(from);
    if (from.opaqueCalls) {
      return true;
    }
    for (const read of from.reads) {
      if (isMemo(read.declaration)) {
        return true;
      }
    }
    for (const callee of from.calls) {
      if (callee.kind === 'function' && callee.site && reads(callee.site)) {
        return true;
      }
    }
    return false;
  }
  for (const callee of site.calls) {
    if (callee.kind === 'function' && callee.site && reads(callee.site)) {
      return true;
    }
  }
  return false;
}

/**
 * True if a value of markup can be a promise, which the browser writes once it settles: a call,
 * such as `{load(id)}` or `title=getTitle()`, or a read of a prop typed as a promise. A call of a
 * macro of brumate, such as `$isPending`, of `String` or of a method of strings and arrays, such
 * as `name.toUpperCase()`, gives no promise, nor does a string, a number or a property. An
 * object can hold one, for a spread.
 */
export function mayBePromise(node: oxc.Node, site: Site | undefined): boolean {
  switch (node.type) {
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
    case 'TSSatisfiesExpression':
    case 'TSNonNullExpression':
      return mayBePromise(node.expression, site);
    case 'ConditionalExpression':
      return mayBePromise(node.consequent, site) || mayBePromise(node.alternate, site);
    case 'LogicalExpression':
      return mayBePromise(node.left, site) || mayBePromise(node.right, site);
    case 'SequenceExpression':
      return mayBePromise(node.expressions.at(-1)!, site);
    case 'NewExpression':
      return node.callee.type === 'Identifier' && node.callee.name === 'Promise';
    case 'TaggedTemplateExpression':
    case 'ImportExpression':
      return true;
    // The attributes of a spread, such as `{...{ title: getTitle() }}`.
    case 'ObjectExpression':
      for (const property of node.properties) {
        if (
          mayBePromise(property.type === 'SpreadElement' ? property.argument : property.value, site)
        ) {
          return true;
        }
      }
      return false;
    case 'CallExpression': {
      const callee = node.callee;
      if (callee.type === 'Identifier') {
        return !callee.name.startsWith('$') && !PLAIN_FUNCTIONS.has(callee.name);
      }
      return !(
        callee.type === 'MemberExpression' &&
        callee.property.type === 'Identifier' &&
        PLAIN_METHODS.has(callee.property.name)
      );
    }
    case 'Identifier':
      for (const reference of site?.reads ?? []) {
        if (reference.declaration.promise === true && reference.range.start === node.start) {
          return true;
        }
      }
      return false;
    default:
      return false;
  }
}

/**
 * True if the markup of a `#loading` body may wait for something other than
 * the memos it reads, so the body cannot render in place when those memos
 * are ready: a child component, a dynamic tag, a template, an insert of
 * a prop, which can be a promise or the children of a parent, or an insert or
 * attribute whose value can be a promise, such as a call. Bodies that render
 * later, such as those of a `#loading` or a `#defer` inside it, wait on their
 * own.
 */
export function mayWait(plan: Plan, nodes: Markup[]): boolean {
  function insertWaits(node: InsertNode): boolean {
    const site = findSite(plan, node.expression.ast);
    if (mayBePromise(node.expression.ast, site)) {
      return true;
    }
    if (!site) {
      return false;
    }
    for (const read of site.reads) {
      const kind = read.declaration.kind;
      if (kind === 'prop' || kind === 'props-rest' || kind === 'template') {
        return true;
      }
    }
    return false;
  }
  // An attribute or spread whose value can be a promise: the server sends the element once it
  // settles.
  function attributesWait(node: ElementNode): boolean {
    for (const attribute of node.attributes) {
      const value =
        attribute.kind === 'value' || attribute.kind === 'spread' || attribute.kind === 'computed'
          ? attribute.value
          : true;
      if (value !== true && mayBePromise(value.ast, findSite(plan, value.ast))) {
        return true;
      }
    }
    return false;
  }
  for (const node of nodes) {
    switch (node.kind) {
      case 'component':
      case 'dynamic':
        return true;
      case 'insert':
        if (insertWaits(node)) {
          return true;
        }
        break;
      case 'element':
        if (attributesWait(node) || mayWait(plan, node.children)) {
          return true;
        }
        break;
      case 'fragment':
        if (mayWait(plan, node.children)) {
          return true;
        }
        break;
      case 'text':
      case 'listener':
        break;
      default: {
        let bodies: ReturnType<typeof blockBodies>;
        if (node.kind === 'loading' || node.kind === 'defer' || node.kind === 'client') {
          bodies = node.fallback ? [node.fallback] : [];
        } else {
          bodies = blockBodies(node);
        }
        for (const body of bodies) {
          if (mayWait(plan, body.children)) {
            return true;
          }
        }
      }
    }
  }
  return false;
}

/** Expressions that run code the compiler cannot see, or that a memo should not hold. */
const UNSAFE_NODES = new Set([
  'CallExpression',
  'NewExpression',
  'TaggedTemplateExpression',
  'AwaitExpression',
  'YieldExpression',
  'ImportExpression',
  'AssignmentExpression',
  'UpdateExpression',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'ClassExpression',
]);

/** True if an expression calls no code and, unless `members`, reads no property. */
function isSafe(node: oxc.Node, members: boolean): boolean {
  if (UNSAFE_NODES.has(node.type)) {
    return false;
  }
  if (!members && (node.type === 'MemberExpression' || node.type === 'ChainExpression')) {
    return false;
  }
  for (const [, child] of children(node)) {
    if (!isSafe(child, members)) {
      return false;
    }
  }
  return true;
}

/** True if a name in the code of a site reads a declaration that `plain` accepts. */
export function readsPlain(
  site: Site | undefined,
  name: oxc.Node,
  plain: (declaration: Declaration) => boolean,
): boolean {
  for (const read of site?.reads ?? []) {
    if (read.range.start === name.start && read.range.end === name.end && plain(read.declaration)) {
      return true;
    }
  }
  return false;
}

// Compound assignments that give a primitive whatever the value that they assign.
const ARITHMETIC_ASSIGNMENTS = new Set([
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '**=',
  '<<=',
  '>>=',
  '>>>=',
  '&=',
  '|=',
  '^=',
]);

/** Returns the assignment or update of a site whose target is at `at`. */
function writeAt(node: oxc.Node, at: number): oxc.Node | undefined {
  if (
    (node.type === 'AssignmentExpression' &&
      node.left.type === 'Identifier' &&
      node.left.start === at) ||
    (node.type === 'UpdateExpression' &&
      node.argument.type === 'Identifier' &&
      node.argument.start === at)
  ) {
    return node;
  }
  for (const [, child] of children(node)) {
    const found = writeAt(child, at);
    if (found) {
      return found;
    }
  }
  return undefined;
}

/**
 * Returns the memos and signals that always hold a primitive on the server,
 * so the server reads them as plain values.
 *
 * - A memo gives a primitive and calls nothing, so it is never a promise and
 *   needs no render context. Each memo that it reads is one too, so no read
 *   waits for a load. A memo that the server would not compute where it is
 *   declared reads no property, because computing it early must not throw.
 * - A signal starts with a primitive, and each write gives a primitive, such
 *   as `count++`. A signal that an element ref sets is left out.
 */
export function plainValues(plan: Plan, blocking: Set<Declaration>): Set<Declaration> {
  const result = new Set<Declaration>();
  const visiting = new Set<Declaration>();
  function check(declaration: Declaration): boolean {
    if (result.has(declaration)) {
      return true;
    }
    if (visiting.has(declaration)) {
      return false;
    }
    visiting.add(declaration);
    const plain =
      declaration.kind === 'signal' ? isPlainSignal(declaration) : isPlainMemo(declaration);
    visiting.delete(declaration);
    if (plain) {
      result.add(declaration);
    }
    return plain;
  }
  function isPlainMemo(declaration: Declaration): boolean {
    const site = declaration.site;
    if (
      declaration.kind !== 'memo' ||
      declaration.writable ||
      declaration.optimistic ||
      site === undefined ||
      !isPrimitive(site.node, (name) => readsPlain(site, name, check)) ||
      !isSafe(site.node, blocking.has(declaration)) ||
      !cannotThrow(site.node)
    ) {
      return false;
    }
    for (const read of site.reads) {
      if (isMemo(read.declaration) && !check(read.declaration)) {
        return false;
      }
    }
    return true;
  }
  function isPlainSignal(declaration: Declaration): boolean {
    if (declaration.refs.length > 0) {
      return false;
    }
    const init = declaration.init;
    if (init) {
      const site = findSite(plan, init);
      if (!isPrimitive(init, (name) => readsPlain(site, name, check))) {
        return false;
      }
    }
    for (const write of declaration.writes) {
      const node = writeAt(write.site.node, write.range.start);
      if (node?.type === 'UpdateExpression') {
        continue;
      }
      if (node?.type !== 'AssignmentExpression') {
        return false;
      }
      if (
        !ARITHMETIC_ASSIGNMENTS.has(node.operator) &&
        !isPrimitive(node.right, (name) => readsPlain(write.site, name, check))
      ) {
        return false;
      }
    }
    return true;
  }
  for (const declaration of plan.graph.model.declarations) {
    check(declaration);
  }
  return result;
}
