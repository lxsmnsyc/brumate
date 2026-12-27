// Reports every use of a JS API, JS syntax or CSS feature in shipped client code that a browser of
// the query in `.browserslistrc` lacks. Run it with `pnpm check:browsers` (Node 22.18 or later,
// which strips types). Options:
//   --json         print the violations as JSON
//   --files        print the files that it scans and their ignore comments, then stop
//   --dist <dir>   also scan the .js and .mjs files of a build output (repeat for more folders)
//
// What it scans:
//   shipped  `packages/brumate/src/runtime` files that the browser loads (every file that the
//            entry modules in BROWSER_ROOTS import, directly or with `import()`),
//            `packages/brumate/forms` and
//            `packages/ui/src` (.ts, .css, and the `<script>` and `<style>` blocks of .brm files).
//   built    the .js and .mjs files of each --dist folder, such as `website/dist/client`. They hold
//            the code that the compiler writes, which no source file shows. CSS of a build is left
//            out: it is the CSS of the app, and the CSS of @brumate/ui is read from source. A `built`
//            violation sets the exit code like a shipped one.
//   dev      `devtools*.ts` and `devtools-panel/**`, which load in the browser in dev only. They are
//            reported apart and do not set the exit code.
// Server-only files (`server.ts`, `codegen/**`, `vite.ts`, `cli.ts`) are not scanned.
//
// Data: `browserslist` gives the floor (the oldest version of each browser of the query).
// `@mdn/browser-compat-data` (BCD) gives the first version that has a feature. A feature is a
// violation when a browser of the floor has an older version than the first one that supports it.
// Browsers that BCD does not cover (UC, QQ) are skipped.
//
// How a use is found:
//   API     `new Foo`, a bare global, `Foo.name` on a global or a known global object such as
//           `document`, and `x.name`. A string key (`x['name']`, or a template with no `${}`) is read
//           like a name. A name on an unknown receiver (`x.name`) is a violation only when every core
//           interface (CORE_TYPES) that BCD lists with that name lacks it at the floor. A partial
//           implementation in BCD counts as support.
//   syntax  AST nodes with a BCD entry, such as `?.`, `??=`, `#x`, `static {}`, top-level await,
//           and regex lookbehind, named groups, property escapes and flags.
//   CSS     properties, at-rules, pseudo-classes and elements, functions, units and nesting.
//
// Unsure sites, in `built` files only. `role` and the `aria*` properties that reflect an attribute of
// `Element` are also common fields of plain objects, such as the merged attributes that the compiler
// reads. A minified build does not say which is which. So such a name is listed apart as unsure and
// does not set the exit code, unless the receiver is an element that the script knows:
//   - `document.body`, `.documentElement`, `.activeElement`, `.parentElement`, `.firstElementChild`,
//     `.lastElementChild`, `.nextElementSibling` or `.previousElementSibling`,
//   - a call of `querySelector`, `closest`, `getElementById`, `createElement`, `createElementNS` or
//     `elementFromPoint`,
//   - or a variable in scope whose declaration has one of these as its value.
// What this hides from the exit code: a real use in a build on any other element. `event.target`,
// `currentTarget`, `firstChild`, `children[0]` and the results of `querySelectorAll` come out unsure,
// and so do parameters, destructured and loop variables, and variables assigned after their
// declaration. `ariaNotify` and the element references (`aria*Element`, `aria*Elements`) are never
// unsure. Source files have no unsure sites.
//
// Arguments. An older browser ignores an argument or an option that it lacks, without an error, so
// the check reads them too. BCD has an entry for many of them, below the entry of the function:
//   option     `options_<key>_parameter`, `<key>_option` or a child of `options_parameter`, and the
//              same with `init`, `settings` and `configuration`. It is used by a call of the
//              function with an object literal, or with a variable that holds one, that has `<key>`.
//   parameter  a name with no key, such as `submitter`. BCD does not say which argument it is, so
//              PARAMETERS lists the ones that the check knows. A new one is added there by hand.
// HARMLESS_OPTIONS lists the options that are not reported, and DEFAULT_VALUES those that are not
// reported with their default value.
// The receiver of a method is found as for an API: a static, a global object, or else the core types
// that have the method. An argument use is guarded only when its function has a probe: a `try` block
// with a statement that is only a `new` of the same constructor with as many arguments, so that a
// browser with the argument throws. The rules below do not guard it.
//
// Guarded uses are not reported. An API use named `N` is guarded when:
//   1. it sits in a position that tests it: the operand of `typeof`, the left side of `in`, the left
//      side of `??` or `||`, the test of `if` or `?:`, or an optional chain (`x.N?.()`, `x?.N`);
//   2. or it is a read of a property of `window` or `globalThis` that nothing calls, constructs or
//      dereferences (`const t = globalThis.trustedTypes`), since a missing property is `undefined`;
//   3. or it sits in the branch of an `if`, `?:`, `&&` or `||` whose test (or left side) names `N`:
//      `typeof x.N`, `'N' in x`, `x.N`, `x?.N` or a bare `N`.
// Syntax and CSS are never guarded, since a syntax error stops the whole module. A `try` block is not a
// guard. A guard on a different name does not count, so `typeof x === 'function'` guards only the use
// of that `x`. A use after an early return (`if (!x.N) return;`) is reported.
//
// Ignore comments hide a false positive or a progressive feature. The comment sits alone on the line
// before the site and needs a reason:
//   // browsers-ignore: <reason>        in a script
//   /* browsers-ignore: <reason> */     in CSS
// It hides every violation that starts on the next line, and nothing else. A comment without a reason,
// or one that shares its line with code, does nothing. `--files` and `--json` list the comments. A
// minifier removes comments, so a comment in a source file does not hide a `built` violation.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import bcd from '@mdn/browser-compat-data' with { type: 'json' };
import browserslist from 'browserslist';
import { parseSync } from 'oxc-parser';
import { parse as parseCss } from 'postcss';
import type { Root } from 'postcss';

interface Node {
  type: string;
  start: number;
  end: number;
  [key: string]: any;
}

type Floor = Map<string, number[]>;

interface Need {
  browser: string;
  first: string;
}

export interface Violation {
  file: string;
  line: number;
  column: number;
  kind: 'api' | 'syntax' | 'css';
  name: string;
  feature: string;
  needs: Need[];
}

// A line that an ignore comment hides, with the reason that the comment gives.
export interface Ignore {
  file: string;
  line: number;
  reason: string;
}

// The result of the check of one script or style.
interface Result {
  violations: Violation[];
  // ARIA names on a receiver that may be a plain object, in built output.
  unsure: Violation[];
  ignores: Ignore[];
  error?: string;
}

const IGNORE_COMMENT = /^\s*browsers-ignore:\s*(\S[\s\S]*?)\s*$/;

// The key of the support data of a feature in BCD.
const COMPAT = '__compat';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Entry modules that the browser loads. Their imports are followed.
const BROWSER_ROOTS = [
  'boot.ts',
  'client.ts',
  'navigate.ts',
  'events.ts',
  'view-transitions.ts',
  'hot.ts',
  'client-routes.ts',
  'bundles.ts',
  'defer.ts',
  'forms.ts',
  'rpc.ts',
  'calls.ts',
  'signals.ts',
  'store.ts',
  'produce.ts',
  'produce-collections.ts',
  'batch.ts',
  'context.ts',
  'html.ts',
  'search-params.ts',
  'sheets.ts',
  'loader.ts',
  'static-loader.ts',
  'env.ts',
  'gather.ts',
  'values.ts',
  // `brumate/forms`, which the compiler copies into the component that calls it.
  '../../forms/forms.brm.ts',
];

// Maps browserslist names to BCD names. Browsers with no BCD data (and_uc, and_qq, kaios) are left out.
const BCD_BROWSERS: Record<string, string> = {
  chrome: 'chrome',
  and_chr: 'chrome_android',
  edge: 'edge',
  firefox: 'firefox',
  and_ff: 'firefox_android',
  safari: 'safari',
  ios_saf: 'safari_ios',
  samsung: 'samsunginternet_android',
  opera: 'opera',
  op_mob: 'opera_android',
  android: 'webview_android',
};

// Global objects that are not interface names, mapped to the interface that holds their members.
const GLOBAL_OBJECTS: Record<string, string> = {
  document: 'Document',
  navigator: 'Navigator',
  location: 'Location',
  history: 'History',
  performance: 'Performance',
  screen: 'Screen',
  crypto: 'Crypto',
  window: 'Window',
  globalThis: 'Window',
  self: 'Window',
};

const GLOBAL_WINDOWS = new Set(['window', 'globalThis', 'self']);

// BCD paths of the syntax that the AST walk finds.
const SYNTAX = {
  optionalChaining: 'javascript.operators.optional_chaining',
  nullish: 'javascript.operators.nullish_coalescing',
  nullishAssign: 'javascript.operators.nullish_coalescing_assignment',
  orAssign: 'javascript.operators.logical_or_assignment',
  andAssign: 'javascript.operators.logical_and_assignment',
  exponent: 'javascript.operators.exponentiation',
  publicField: 'javascript.classes.public_class_fields',
  privateField: 'javascript.classes.private_class_fields',
  privateMethod: 'javascript.classes.private_class_methods',
  privateIn: 'javascript.classes.private_class_fields_in',
  staticBlock: 'javascript.classes.static.initialization_blocks',
  topLevelAwait: 'javascript.operators.await.top_level',
  bigint: 'javascript.builtins.BigInt',
  separators: 'javascript.grammar.numeric_separators',
  dynamicImport: 'javascript.operators.import',
  importMeta: 'javascript.operators.import_meta',
  importAttributes: 'javascript.statements.import.import_attributes',
  forAwait: 'javascript.statements.for_await_of',
  optionalCatch: 'javascript.statements.try_catch.optional_catch_binding',
  objectSpread: 'javascript.operators.spread.spread_in_object_literals',
  asyncGenerator: 'javascript.statements.async_generator_function',
  lookbehind: 'javascript.regular_expressions.lookbehind_assertion',
  namedGroup: 'javascript.regular_expressions.named_capturing_group',
  propertyEscape: 'javascript.regular_expressions.unicode_character_class_escape',
  regexModifier: 'javascript.regular_expressions.modifier',
  flagD: 'javascript.builtins.RegExp.hasIndices',
  flagS: 'javascript.builtins.RegExp.dotAll',
  flagV: 'javascript.builtins.RegExp.unicodeSets',
  flagY: 'javascript.builtins.RegExp.sticky',
};

// The position of the arguments that BCD names but does not place.
const PARAMETERS: Record<string, number> = {
  'api.FormData.FormData.submitter': 1,
  'javascript.builtins.Intl.PluralRules.PluralRules.options_parameter': 1,
  'api.URLSearchParams.delete.value_parameter': 1,
  'api.URLSearchParams.has.value_parameter': 1,
};

// Options that a browser without them loses nothing by, so they are not reported.
const HARMLESS_OPTIONS = new Set([
  // Needed for a stream body only, which the browsers without it cannot send at all.
  'api.Request.Request.options_parameter.duplex',
  'api.fetch.options_parameter.duplex',
]);

// Options whose default value changes nothing where the option is missing.
const DEFAULT_VALUES: Record<string, unknown> = {
  // `@internationalized/number`, which `@brumate/ui` uses, passes them.
  'javascript.builtins.Intl.NumberFormat.NumberFormat.options_parameter.options_roundingIncrement_parameter': 1,
  'javascript.builtins.Intl.NumberFormat.NumberFormat.options_parameter.options_roundingPriority_parameter':
    'auto',
  'javascript.builtins.Intl.NumberFormat.NumberFormat.options_parameter.options_roundingMode_parameter':
    'halfExpand',
};

// The names of BCD entries of options: `options_keepalive_parameter` and `mediation_option`.
const OPTION_GROUP = /^(?:options|init|settings|configuration)(?:_parameter)?$/;
const OPTION_ENTRY =
  /^(?:(?:options|init|settings|configuration)_([A-Za-z]+)_parameter|([A-Za-z]+)_option)$/;

const NEUTRAL_KEYS = new Set(['type', 'start', 'end', 'loc', 'range']);

// Support data

/** Reads the query of `.browserslistrc` as one line. */
export function readQuery(root = ROOT): string {
  const lines: string[] = [];
  for (const line of readFileSync(join(root, '.browserslistrc'), 'utf8').split('\n')) {
    if (line.trim() !== '' && !line.startsWith('#')) {
      lines.push(line.trim());
    }
  }
  return lines.join(', ');
}

/** Reads the floor of a browserslist query: the oldest version of each BCD browser. */
export function loadFloor(query: string): Floor {
  const floor: Floor = new Map();
  for (const entry of browserslist(query)) {
    const [name, versions] = entry.split(' ');
    const browser = BCD_BROWSERS[name];
    if (browser === undefined) {
      continue;
    }
    // A range such as `15.6-15.8` counts as its lowest version.
    const version = parseVersion(versions.split('-')[0]);
    const known = floor.get(browser);
    if (known === undefined || compareVersions(version, known) < 0) {
      floor.set(browser, version);
    }
  }
  return floor;
}

function parseVersion(text: string): number[] {
  const parts: number[] = [];
  for (const part of text.replace('≤', '').split('.')) {
    parts.push(Number(part));
  }
  return parts;
}

function compareVersions(left: number[], right: number[]): number {
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index++) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

/** Finds a BCD entry by its dotted path. */
function findFeature(path: string): any {
  let current: any = bcd;
  for (const key of path.split('.')) {
    current = current?.[key];
    if (current === undefined) {
      return undefined;
    }
  }
  return current;
}

/** Returns the first version that supports a feature in a browser, or null when it is unknown. */
function firstVersion(compat: any, browser: string): string | null | undefined {
  const raw = compat.support?.[browser];
  if (raw === undefined) {
    return undefined;
  }
  const statements: any[] = Array.isArray(raw) ? raw : [raw];
  // The earliest statement without a prefix, flag or alternative name counts. A partial
  // implementation counts as support too: BCD marks many old, working versions as partial.
  let best: number[] | undefined;
  let bestText: string | undefined;
  let unknown = false;
  for (const statement of statements) {
    if (statement.prefix || statement.flags || statement.alternative_name) {
      continue;
    }
    const added = statement.version_added;
    let text: string;
    if (added === true) {
      text = '0';
    } else if (added === false || added === 'preview') {
      continue;
    } else if (added === null || added === undefined) {
      unknown = true;
      continue;
    } else {
      text = String(added).replace('≤', '');
    }
    const version = parseVersion(text);
    if (best === undefined || compareVersions(version, best) < 0) {
      best = version;
      bestText = text;
    }
  }
  if (bestText !== undefined) {
    return bestText;
  }
  return unknown ? null : 'none';
}

/** Lists the browsers of the floor that lack a feature, with the first version that has it. */
function missingIn(path: string, floor: Floor): Need[] | undefined {
  const feature = findFeature(path);
  const compat = feature?.[COMPAT];
  if (compat === undefined) {
    return undefined;
  }
  const needs: Need[] = [];
  for (const [browser, version] of floor) {
    const first = firstVersion(compat, browser);
    // An unknown or missing entry is not a violation.
    if (first === undefined || first === null) {
      continue;
    }
    if (first === 'none' || compareVersions(version, parseVersion(first)) < 0) {
      needs.push({ browser, first });
    }
  }
  return needs;
}

/** Checks that the path of a feature exists in BCD, so a rename in a new BCD version fails fast. */
export function hasFeature(path: string): boolean {
  return findFeature(path)?.[COMPAT] !== undefined;
}

export function syntaxPaths(): string[] {
  return Object.values(SYNTAX);
}

export function argumentPaths(): string[] {
  return [...Object.keys(PARAMETERS), ...HARMLESS_OPTIONS, ...Object.keys(DEFAULT_VALUES)];
}

// Interfaces and built-ins whose members the check looks up by name when the receiver is unknown.
// Other types share member names such as `ready`, `direction` or `take` with user code, so a
// member of a type that is not here is checked only on a known receiver, such as
// `document.startViewTransition` or `Object.hasOwn`. A miss on `transition.ready` is the cost.
const CORE_TYPES = new Set([
  'Array',
  'Map',
  'Promise',
  'Set',
  'String',
  'TypedArray',
  'ChildNode',
  'DOMTokenList',
  'Document',
  'Element',
  'EventTarget',
  'Headers',
  'HTMLElement',
  'Node',
  'ParentNode',
  'Range',
]);

// Member index: a member name to the BCD paths of the interfaces and built-ins that have it.
let memberIndex: Map<string, string[]> | undefined;

function getMemberIndex(): Map<string, string[]> {
  if (memberIndex !== undefined) {
    return memberIndex;
  }
  memberIndex = new Map();
  const groups: [string, any][] = [];
  for (const [name, entry] of Object.entries<any>(bcd.api)) {
    if (CORE_TYPES.has(name)) {
      groups.push([`api.${name}`, entry]);
    }
  }
  for (const [name, entry] of Object.entries<any>(bcd.javascript.builtins)) {
    if (CORE_TYPES.has(name)) {
      groups.push([`javascript.builtins.${name}`, entry]);
    }
  }
  for (const [base, entry] of groups) {
    for (const [member, value] of Object.entries<any>(entry)) {
      if (member === COMPAT || value?.[COMPAT] === undefined) {
        continue;
      }
      // Static members and events are not reached with `x.name`.
      if (
        member.endsWith('_static') ||
        member.endsWith('_event') ||
        !/^[A-Za-z_$][\w$]*$/.test(member)
      ) {
        continue;
      }
      const list = memberIndex.get(member) ?? [];
      list.push(`${base}.${member}`);
      memberIndex.set(member, list);
    }
  }
  return memberIndex;
}

// JS

interface Context {
  file: string;
  imported: Set<string>;
  floor: Floor;
  lineStarts: number[];
  lineOffset: number;
  declared: Set<string>;
  isBuilt: boolean;
  violations: Violation[];
  unsure: Violation[];
}

function getLineStarts(source: string): number[] {
  const starts = [0];
  for (let index = 0; index < source.length; index++) {
    if (source.charCodeAt(index) === 10) {
      starts.push(index + 1);
    }
  }
  return starts;
}

function getPosition(lineStarts: number[], offset: number): { line: number; column: number } {
  // Binary search for the last line that starts at or before the offset.
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (lineStarts[middle] <= offset) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  return { line: low + 1, column: offset - lineStarts[low] + 1 };
}

function isNode(value: unknown): value is Node {
  return typeof value === 'object' && value !== null && typeof (value as Node).type === 'string';
}

function getChildren(node: Node): Node[] {
  const children: Node[] = [];
  for (const key of Object.keys(node)) {
    if (NEUTRAL_KEYS.has(key)) {
      continue;
    }
    const value = node[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) {
          children.push(item);
        }
      }
    } else if (isNode(value)) {
      children.push(value);
    }
  }
  return children;
}

function collectPatternNames(pattern: Node | null | undefined, names: Set<string>): void {
  if (!isNode(pattern)) {
    return;
  }
  switch (pattern.type) {
    case 'Identifier':
      names.add(pattern.name);
      break;
    case 'ObjectPattern':
      for (const property of pattern.properties) {
        collectPatternNames(
          property.type === 'RestElement' ? property.argument : property.value,
          names,
        );
      }
      break;
    case 'ArrayPattern':
      for (const element of pattern.elements) {
        collectPatternNames(element, names);
      }
      break;
    case 'AssignmentPattern':
      collectPatternNames(pattern.left, names);
      break;
    case 'RestElement':
      collectPatternNames(pattern.argument, names);
      break;
    case 'TSParameterProperty':
      collectPatternNames(pattern.parameter, names);
      break;
  }
}

/** Collects every name that the file declares, so a local `Set` or `escape` is not a global. */
function collectDeclared(root: Node, imported: Set<string>): Set<string> {
  const names = new Set<string>();
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    switch (node.type) {
      case 'VariableDeclarator':
        collectPatternNames(node.id, names);
        break;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        collectPatternNames(node.id, names);
        for (const param of node.params ?? []) {
          collectPatternNames(param, names);
        }
        break;
      case 'ClassDeclaration':
      case 'ClassExpression':
        collectPatternNames(node.id, names);
        break;
      case 'ImportSpecifier':
      case 'ImportDefaultSpecifier':
      case 'ImportNamespaceSpecifier':
        collectPatternNames(node.local, names);
        collectPatternNames(node.local, imported);
        break;
      case 'CatchClause':
        collectPatternNames(node.param, names);
        break;
    }
    for (const child of getChildren(node)) {
      stack.push(child);
    }
  }
  return names;
}

function report(
  context: Context,
  node: Node,
  kind: Violation['kind'],
  name: string,
  feature: string,
  needs: Need[],
): void {
  const position = getPosition(context.lineStarts, node.start);
  context.violations.push({
    file: context.file,
    line: position.line + context.lineOffset,
    column: position.column,
    kind,
    name,
    feature,
    needs,
  });
}

function reportSyntax(context: Context, node: Node, name: string, path: string): void {
  const needs = missingIn(path, context.floor);
  if (needs !== undefined && needs.length > 0) {
    report(context, node, 'syntax', name, path, needs);
  }
}

/** The name of a member: `x.name`, `x['name']` or a template key with no `${}`. */
function getKey(member: Node): string | undefined {
  const property: Node = member.property;
  if (member.computed) {
    // A minifier may write a string key as a template.
    return getPlainText(property);
  }
  return property.type === 'Identifier' ? property.name : undefined;
}

/** The text of a string, or of a template with no `${}`. */
function getPlainText(node: Node): string | undefined {
  if (node.type === 'TemplateLiteral' && node.expressions.length > 0) {
    return undefined;
  }
  return getStaticText(node);
}

/** True when a subtree names `name` as an identifier, a member or a string. */
function mentions(node: Node | undefined, name: string): boolean {
  if (node === undefined) {
    return false;
  }
  const stack: Node[] = [node];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.type === 'Identifier' && current.name === name) {
      return true;
    }
    if (current.type === 'Literal' && current.value === name) {
      return true;
    }
    if (current.type === 'MemberExpression' && getKey(current) === name) {
      return true;
    }
    // A template names a feature as a key or as the left side of `in` only. Elsewhere it is text.
    if (current.type === 'BinaryExpression' && current.operator === 'in') {
      if (getPlainText(current.left) === name) {
        return true;
      }
    }
    for (const child of getChildren(current)) {
      stack.push(child);
    }
  }
  return false;
}

/** Applies the guard rule of the file header to the use of `name` at `use`. */
function isGuarded(name: string, use: Node, path: Node[]): boolean {
  // `path` holds the ancestors, the parent last.
  const parent = path[path.length - 1];
  // A call or `new` runs the feature. Anything else only reads it.
  const isRun =
    parent !== undefined &&
    ((parent.type === 'CallExpression' && parent.callee === use) ||
      (parent.type === 'NewExpression' && parent.callee === use));
  let child: Node = use;
  for (let index = path.length - 1; index >= 0; index--) {
    const ancestor = path[index];
    switch (ancestor.type) {
      case 'ChainExpression':
        break;
      case 'CallExpression':
        // `x.N?.()` asks whether `N` exists.
        if (ancestor.callee === child && ancestor.optional) {
          return true;
        }
        break;
      case 'UnaryExpression':
        // `typeof x.N` and `!x.N` only read the member.
        if (ancestor.operator === 'typeof') {
          return true;
        }
        if (ancestor.operator === '!' && !isRun) {
          return true;
        }
        break;
      case 'BinaryExpression':
        // `'N' in x` names the member in the left operand.
        if (ancestor.operator === 'in' && ancestor.left === child) {
          return true;
        }
        break;
      case 'LogicalExpression':
        if (ancestor.operator === '&&') {
          if (ancestor.right === child && mentions(ancestor.left, name)) {
            return true;
          }
          if (ancestor.left === child && !isRun) {
            return true;
          }
        } else if (ancestor.left === child && !isRun) {
          // `x.N ?? fallback` and `x.N || fallback`.
          return true;
        } else if (
          ancestor.operator === '||' &&
          ancestor.right === child &&
          mentions(ancestor.left, name)
        ) {
          // `typeof x.N !== 'function' || x.N()`.
          return true;
        }
        break;
      case 'IfStatement':
      case 'ConditionalExpression':
        if (ancestor.test === child) {
          if (!isRun) {
            return true;
          }
        } else if (mentions(ancestor.test, name)) {
          return true;
        }
        break;
      default:
        break;
    }
    child = ancestor;
  }
  return false;
}

function isOptionalUse(use: Node): boolean {
  // `x?.N`
  return use.type === 'MemberExpression' && use.optional === true;
}

function checkApiPaths(
  context: Context,
  node: Node,
  name: string,
  paths: string[],
  needAll: boolean,
  path: Node[],
): void {
  // Each candidate path gives the browsers that lack it. With `needAll`, the use is a violation
  // only when every candidate lacks it, and the report names the candidate that is first available.
  let reported: { path: string; needs: Need[] } | undefined;
  let any = false;
  for (const candidate of paths) {
    const needs = missingIn(candidate, context.floor);
    if (needs === undefined) {
      continue;
    }
    any = true;
    if (needs.length === 0) {
      if (needAll) {
        return;
      }
      continue;
    }
    if (reported === undefined) {
      reported = { path: candidate, needs };
    }
  }
  if (!any || reported === undefined) {
    return;
  }
  if (isOptionalUse(node) || isGuarded(name, node, path)) {
    return;
  }
  report(context, node, 'api', name, reported.path, reported.needs);
}

function checkGlobal(context: Context, node: Node, name: string, path: Node[]): void {
  if (context.declared.has(name)) {
    return;
  }
  const paths = [`api.${name}`, `javascript.builtins.${name}`, `api.Window.${name}`];
  // A global that `window.name` or `name` reads is one feature. Any path that exists is enough.
  const existing: string[] = [];
  for (const candidate of paths) {
    if (hasFeature(candidate)) {
      existing.push(candidate);
    }
  }
  if (existing.length === 0) {
    return;
  }
  checkApiPaths(context, node, name, existing, false, path);
}

// Members and methods that give an element.
const ELEMENT_MEMBERS = new Set([
  'documentElement',
  'activeElement',
  'parentElement',
  'firstElementChild',
  'lastElementChild',
  'nextElementSibling',
  'previousElementSibling',
]);
const ELEMENT_CALLS = new Set([
  'querySelector',
  'closest',
  'getElementById',
  'createElement',
  'createElementNS',
  'elementFromPoint',
]);

/**
 * True when a name reflects an ARIA attribute of `Element` and BCD knows it on no other core type.
 * The `aria*` members of the ARIAMixin interface are properties. A method, such as `ariaNotify`, and
 * an element reference (`aria*Element`, `aria*Elements`) reflect no attribute value.
 */
function isAriaName(name: string, paths: string[]): boolean {
  for (const path of paths) {
    if (path !== `api.Element.${name}`) {
      return false;
    }
  }
  if (name === 'role') {
    return true;
  }
  const spec = String(findFeature(`api.Element.${name}`)?.[COMPAT]?.spec_url);
  return /^aria[A-Z]/.test(name) && spec.includes('#dom-ariamixin-') && !/Elements?$/.test(name);
}

/** True when the script knows that an expression gives an element. See the file header. */
function isElement(node: Node, path: Node[], seen = new Set<Node>()): boolean {
  switch (node.type) {
    case 'ChainExpression':
    case 'ParenthesizedExpression':
      return isElement(node.expression, path, seen);
    case 'AssignmentExpression':
      return isElement(node.right, path, seen);
    case 'SequenceExpression':
      return isElement(node.expressions[node.expressions.length - 1], path, seen);
    case 'LogicalExpression':
      return isElement(node.left, path, seen) || isElement(node.right, path, seen);
    case 'ConditionalExpression':
      return isElement(node.consequent, path, seen) || isElement(node.alternate, path, seen);
    case 'CallExpression': {
      const name = node.callee.type === 'MemberExpression' ? getKey(node.callee) : undefined;
      return name !== undefined && ELEMENT_CALLS.has(name);
    }
    case 'MemberExpression': {
      const name = getKey(node);
      if (name === undefined) {
        return false;
      }
      // `body` is a field of many objects, so it counts on `document` only.
      if (name === 'body') {
        return node.object.type === 'Identifier' && node.object.name === 'document';
      }
      return ELEMENT_MEMBERS.has(name);
    }
    case 'Identifier': {
      const found = findValue(node.name, path);
      // `var a = a.parentElement` would loop.
      if (found === undefined || seen.has(found.value)) {
        return false;
      }
      seen.add(found.value);
      // The value is read in the scope of its declaration, not of the use.
      return isElement(found.value, found.path, seen);
    }
    default:
      return false;
  }
}

// The value of a variable and the ancestors of its declaration.
interface Value {
  value: Node;
  path: Node[];
}

/** The value that the nearest declaration of `name` around a use gives it. */
function findValue(name: string, path: Node[]): Value | undefined {
  for (let index = path.length - 1; index >= 0; index--) {
    const scope = path[index];
    // Step 1: the declarations of a block, of a `switch` or of the head of a loop.
    let statements: (Node | null | undefined)[] = [scope.init, scope.left];
    if (Array.isArray(scope.body)) {
      statements = scope.body;
    } else if (scope.type === 'SwitchStatement') {
      statements = [];
      for (const branch of scope.cases) {
        statements.push(...branch.consequent);
      }
    }
    let declarator = findDeclarator(name, statements);
    // Step 2: a parameter hides an outer variable, and its value is unknown.
    const params = new Set<string>();
    for (const param of [...(scope.params ?? []), scope.param]) {
      collectPatternNames(param, params);
    }
    if (params.has(name)) {
      return undefined;
    }
    // Step 3: a `var` in a nested block belongs to the function or to the file.
    if (declarator === undefined && (scope.type === 'Program' || scope.params !== undefined)) {
      declarator = findDeclarator(name, findVars(scope));
    }
    if (declarator !== undefined) {
      // A destructured name has an unknown value.
      if (declarator.id.type !== 'Identifier' || !declarator.init) {
        return undefined;
      }
      return { value: declarator.init, path: path.slice(0, index + 1) };
    }
  }
  return undefined;
}

/** The declarator of `name` among the variable declarations of a list of statements. */
function findDeclarator(name: string, statements: (Node | null | undefined)[]): Node | undefined {
  for (const statement of statements) {
    const declaration: Node | undefined = statement?.declaration ?? statement ?? undefined;
    if (declaration?.type !== 'VariableDeclaration') {
      continue;
    }
    for (const declarator of declaration.declarations) {
      const names = new Set<string>();
      collectPatternNames(declarator.id, names);
      if (names.has(name)) {
        return declarator;
      }
    }
  }
  return undefined;
}

/** The `var` declarations of a function or of the file, without those of its inner functions. */
function findVars(scope: Node): Node[] {
  const found: Node[] = [];
  const stack = getChildren(scope);
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.type === 'VariableDeclaration' && node.kind === 'var') {
      found.push(node);
    }
    // Only a function has `params`.
    if (node.params === undefined) {
      stack.push(...getChildren(node));
    }
  }
  return found;
}

function checkMember(context: Context, node: Node, path: Node[]): void {
  const name = getKey(node);
  if (name === undefined) {
    return;
  }
  const object: Node = node.object;
  // A member of an imported module or object is not a built-in, such as `v.union` of a validator.
  if (object.type === 'Identifier' && context.imported.has(object.name)) {
    return;
  }
  // `window.Foo` and `globalThis.Foo` read the global `Foo`.
  if (
    object.type === 'Identifier' &&
    GLOBAL_WINDOWS.has(object.name) &&
    !context.declared.has(object.name)
  ) {
    // Reading a missing property of the global object gives `undefined` and does not throw. A read
    // that is not called, constructed or dereferenced is a test of the feature, so it is guarded.
    const parent = path[path.length - 1];
    const isUsed =
      parent !== undefined &&
      ((parent.type === 'CallExpression' && parent.callee === node) ||
        (parent.type === 'NewExpression' && parent.callee === node) ||
        (parent.type === 'MemberExpression' && parent.object === node));
    if (isUsed) {
      checkGlobal(context, node, name, path);
    }
    return;
  }
  if (object.type === 'Identifier' && !context.declared.has(object.name)) {
    const receiver = object.name;
    // A static member of a global class, such as `Object.hasOwn`, `URL.canParse` or `Intl.Segmenter`.
    const statics = [
      `javascript.builtins.${receiver}.${name}`,
      `api.${receiver}.${name}_static`,
      `api.${receiver}.${name}`,
    ];
    const known: string[] = [];
    for (const candidate of statics) {
      if (hasFeature(candidate)) {
        known.push(candidate);
      }
    }
    // Only interface names that start with an upper-case letter are constructors with statics.
    if (known.length > 0 && /^[A-Z]/.test(receiver)) {
      checkApiPaths(context, node, name, known, false, path);
      return;
    }
    const iface = GLOBAL_OBJECTS[receiver];
    if (iface !== undefined && hasFeature(`api.${iface}.${name}`)) {
      checkApiPaths(context, node, name, [`api.${iface}.${name}`], false, path);
      return;
    }
  }
  // An unknown receiver: look at every interface that has the name.
  const candidates = getMemberIndex().get(name);
  if (candidates === undefined) {
    return;
  }
  const count = context.violations.length;
  checkApiPaths(context, node, name, candidates, true, path);
  if (context.isBuilt && isAriaName(name, candidates) && !isElement(object, path)) {
    context.unsure.push(...context.violations.splice(count));
  }
}

function checkRegex(context: Context, node: Node, pattern: string, flags: string): void {
  if (/(?<!\\)\(\?<[=!]/.test(pattern)) {
    reportSyntax(context, node, 'regex lookbehind', SYNTAX.lookbehind);
  }
  if (/(?<!\\)\(\?<[A-Za-z_$]/.test(pattern)) {
    reportSyntax(context, node, 'regex named group', SYNTAX.namedGroup);
  }
  if (/\\[pP]\{/.test(pattern)) {
    reportSyntax(context, node, 'regex property escape', SYNTAX.propertyEscape);
  }
  if (/\(\?[imsx-]+:/.test(pattern)) {
    reportSyntax(context, node, 'regex modifier', SYNTAX.regexModifier);
  }
  const flagPaths: Record<string, string> = {
    d: SYNTAX.flagD,
    s: SYNTAX.flagS,
    v: SYNTAX.flagV,
    y: SYNTAX.flagY,
  };
  for (const flag of flags) {
    const flagPath = flagPaths[flag];
    if (flagPath !== undefined) {
      reportSyntax(context, node, `regex flag ${flag}`, flagPath);
    }
  }
}

// Arguments

/** The key of the option that a BCD entry below `parent` describes, if it describes one. */
function getOptionKey(parent: string, name: string): string | undefined {
  const match = OPTION_ENTRY.exec(name);
  if (match !== null) {
    return match[1] ?? match[2];
  }
  // A child of `options_parameter` is a key, with or without a suffix.
  return OPTION_GROUP.test(parent) ? name : undefined;
}

/** The options of a function that BCD lists, as pairs of a key and a BCD path. */
function listOptions(path: string): [string, string][] {
  const options: [string, string][] = [];
  for (const [name, entry] of Object.entries<any>(findFeature(path) ?? {})) {
    if (name === COMPAT) {
      continue;
    }
    if (OPTION_GROUP.test(name)) {
      for (const child of Object.keys(entry)) {
        const key = child === COMPAT ? undefined : getOptionKey(name, child);
        if (key !== undefined) {
          options.push([key, `${path}.${name}.${child}`]);
        }
      }
      continue;
    }
    const key = getOptionKey('', name);
    if (key !== undefined) {
      options.push([key, `${path}.${name}`]);
    }
  }
  return options;
}

/** The BCD paths of the function that a call or a `new` runs. */
function getCalleePaths(context: Context, node: Node, path: Node[]): string[] {
  const callee: Node = node.callee;
  if (callee.type === 'Identifier') {
    const name: string = callee.name;
    if (context.declared.has(name)) {
      return [];
    }
    // A constructor is a member of its interface with the same name.
    return node.type === 'NewExpression'
      ? [`api.${name}.${name}`, `javascript.builtins.${name}.${name}`]
      : [`api.${name}`];
  }
  if (callee.type !== 'MemberExpression') {
    return [];
  }
  const name = getKey(callee);
  const object: Node = callee.object;
  if (name === undefined) {
    return [];
  }
  if (node.type === 'NewExpression') {
    // `new window.FormData()`, and `new Intl.Segmenter()` of the namespace that has constructors.
    if (GLOBAL_WINDOWS.has(object.name)) {
      return [`api.${name}.${name}`, `javascript.builtins.${name}.${name}`];
    }
    return object.name === 'Intl' ? [`javascript.builtins.Intl.${name}.${name}`] : [];
  }
  if (object.type === 'Identifier') {
    if (context.imported.has(object.name)) {
      return [];
    }
    if (!context.declared.has(object.name)) {
      if (GLOBAL_WINDOWS.has(object.name) && hasFeature(`api.${name}`)) {
        return [`api.${name}`];
      }
      const iface = GLOBAL_OBJECTS[object.name] ?? object.name;
      const known: string[] = [];
      for (const feature of [
        `api.${iface}.${name}`,
        `api.${iface}.${name}_static`,
        `javascript.builtins.${iface}.${name}`,
      ]) {
        if (hasFeature(feature)) {
          known.push(feature);
        }
      }
      if (known.length > 0) {
        return known;
      }
    }
  }
  if ((name === 'has' || name === 'delete') && isSearchParams(object, path)) {
    return [`api.URLSearchParams.${name}`];
  }
  return getMemberIndex().get(name) ?? [];
}

/** The expression inside a type assertion or parentheses. */
function unwrap(node: Node): Node {
  return node.type.startsWith('TS') || node.type === 'ParenthesizedExpression'
    ? unwrap(node.expression)
    : node;
}

/** True when an expression gives a `URLSearchParams`, as far as the script knows. */
function isSearchParams(expression: Node, path: Node[]): boolean {
  const node = unwrap(expression);
  if (node.type === 'MemberExpression') {
    return getKey(node) === 'searchParams';
  }
  if (node.type === 'Identifier') {
    const found = findValue(node.name, path);
    return found !== undefined && isSearchParams(found.value, found.path);
  }
  return node.type === 'NewExpression' && node.callee.name === 'URLSearchParams';
}

/** The value of a property `key` of an object literal, or of a variable that holds one. */
function findProperty(argument: Node, key: string, path: Node[]): Node | undefined {
  const node = unwrap(argument);
  if (node.type === 'Identifier') {
    const found = findValue(node.name, path);
    return found?.value.type === 'ObjectExpression'
      ? findProperty(found.value, key, found.path)
      : undefined;
  }
  if (node.type !== 'ObjectExpression') {
    return undefined;
  }
  for (const property of node.properties) {
    if (property.type !== 'Property') {
      continue;
    }
    const name = property.computed
      ? getPlainText(property.key)
      : (property.key.name ?? property.key.value);
    if (name === key) {
      return property.value;
    }
  }
  return undefined;
}

/** `X` of `new X()` and of `new window.X()`. */
function getConstructorName(callee: Node): string | undefined {
  return callee.type === 'MemberExpression' ? getKey(callee) : callee.name;
}

/**
 * True when the function around a `new` has a probe for it: a `try` block with a statement that
 * is only a `new` of the same constructor with as many arguments. See the file header.
 */
function hasProbe(node: Node, path: Node[]): boolean {
  if (node.type !== 'NewExpression') {
    return false;
  }
  // The nearest function, or the whole file.
  let scope = path[0];
  for (const ancestor of path) {
    if (ancestor.params !== undefined) {
      scope = ancestor;
    }
  }
  const stack: Node[] = [scope];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current.type === 'TryStatement') {
      for (const statement of current.block.body) {
        const run: Node | undefined = statement.expression;
        if (
          run?.type === 'NewExpression' &&
          getConstructorName(run.callee) === getConstructorName(node.callee) &&
          run.arguments.length === node.arguments.length
        ) {
          return true;
        }
      }
    }
    stack.push(...getChildren(current));
  }
  return false;
}

/** Reports the arguments and options of a call that a browser of the floor lacks. */
function checkArguments(context: Context, node: Node, path: Node[]): void {
  const args: Node[] = node.arguments;
  if (args.length === 0) {
    return;
  }
  const candidates = getCalleePaths(context, node, path);
  if (candidates.length === 0) {
    return;
  }
  // Step 1: the parameters that have a known position.
  for (const candidate of candidates) {
    for (const [feature, position] of Object.entries(PARAMETERS)) {
      if (!feature.startsWith(`${candidate}.`) || args.length <= position) {
        continue;
      }
      reportArgument(context, node, path, feature.slice(candidate.length + 1), feature);
    }
  }
  // Step 2: the options. With more than one candidate, such as `focus` on an unknown receiver,
  // the first one that lists the key is reported.
  const found = new Map<string, string>();
  for (const candidate of candidates) {
    for (const [key, feature] of listOptions(candidate)) {
      if (!found.has(key) && !HARMLESS_OPTIONS.has(feature)) {
        found.set(key, feature);
      }
    }
  }
  for (const [key, feature] of found) {
    for (const argument of args) {
      const value = findProperty(argument, key, path);
      const defaultValue = DEFAULT_VALUES[feature];
      // A minifier writes a string as a template.
      const isDefault =
        value !== undefined &&
        defaultValue !== undefined &&
        (value.type === 'Literal'
          ? value.value === defaultValue
          : getPlainText(value) === defaultValue);
      if (value !== undefined && !isDefault) {
        reportArgument(context, node, path, key, feature);
        break;
      }
    }
  }
}

function reportArgument(
  context: Context,
  node: Node,
  path: Node[],
  name: string,
  feature: string,
): void {
  const needs = missingIn(feature, context.floor);
  if (needs !== undefined && needs.length > 0 && !hasProbe(node, path)) {
    report(context, node, 'api', name, feature, needs);
  }
}

function checkSyntax(context: Context, node: Node, path: Node[], functionDepth: number): void {
  const parent = path[path.length - 1];
  switch (node.type) {
    case 'ChainExpression':
      reportSyntax(context, node, 'optional chaining ?.', SYNTAX.optionalChaining);
      break;
    case 'LogicalExpression':
      if (node.operator === '??') {
        reportSyntax(context, node, 'nullish coalescing ??', SYNTAX.nullish);
      }
      break;
    case 'AssignmentExpression':
      if (node.operator === '??=') {
        reportSyntax(context, node, '??=', SYNTAX.nullishAssign);
      } else if (node.operator === '||=') {
        reportSyntax(context, node, '||=', SYNTAX.orAssign);
      } else if (node.operator === '&&=') {
        reportSyntax(context, node, '&&=', SYNTAX.andAssign);
      }
      break;
    case 'BinaryExpression':
      if (node.operator === '**') {
        reportSyntax(context, node, 'exponent **', SYNTAX.exponent);
      } else if (node.operator === 'in' && node.left.type === 'PrivateIdentifier') {
        reportSyntax(context, node, '#x in obj', SYNTAX.privateIn);
      }
      break;
    case 'PropertyDefinition':
    case 'AccessorProperty':
      if (node.key.type === 'PrivateIdentifier') {
        reportSyntax(context, node, 'private class field', SYNTAX.privateField);
      } else {
        reportSyntax(context, node, 'class field', SYNTAX.publicField);
      }
      break;
    case 'MethodDefinition':
      if (node.key.type === 'PrivateIdentifier') {
        reportSyntax(context, node, 'private class method', SYNTAX.privateMethod);
      }
      break;
    case 'StaticBlock':
      reportSyntax(context, node, 'static block', SYNTAX.staticBlock);
      break;
    case 'AwaitExpression':
      if (functionDepth === 0) {
        reportSyntax(context, node, 'top-level await', SYNTAX.topLevelAwait);
      }
      break;
    case 'ForOfStatement':
      if (node.await) {
        reportSyntax(context, node, 'for await', SYNTAX.forAwait);
      }
      break;
    case 'TryStatement':
      if (node.handler && node.handler.param === null) {
        reportSyntax(context, node.handler, 'optional catch binding', SYNTAX.optionalCatch);
      }
      break;
    case 'SpreadElement':
      if (parent?.type === 'ObjectExpression') {
        reportSyntax(context, node, 'object spread', SYNTAX.objectSpread);
      }
      break;
    case 'FunctionDeclaration':
    case 'FunctionExpression':
      if (node.async && node.generator) {
        reportSyntax(context, node, 'async generator', SYNTAX.asyncGenerator);
      }
      break;
    case 'ImportExpression':
      reportSyntax(context, node, 'import()', SYNTAX.dynamicImport);
      break;
    case 'MetaProperty':
      if (node.meta.name === 'import') {
        reportSyntax(context, node, 'import.meta', SYNTAX.importMeta);
      }
      break;
    case 'ImportDeclaration':
    case 'ExportNamedDeclaration':
    case 'ExportAllDeclaration':
      if (node.attributes && node.attributes.length > 0) {
        reportSyntax(context, node, 'import attributes', SYNTAX.importAttributes);
      }
      break;
    case 'NewExpression':
    case 'CallExpression':
      // `new RegExp('(?<=a)b')`: a pattern that is a string or a template is read too.
      if (
        node.callee.type === 'Identifier' &&
        node.callee.name === 'RegExp' &&
        node.arguments.length > 0
      ) {
        const pattern = getStaticText(node.arguments[0]);
        const flags = getStaticText(node.arguments[1]) ?? '';
        if (pattern !== undefined) {
          checkRegex(context, node, pattern, flags);
        }
      }
      break;
    case 'Literal':
      if (node.regex) {
        checkRegex(context, node, node.regex.pattern, node.regex.flags);
      } else if (typeof node.bigint === 'string') {
        reportSyntax(context, node, 'BigInt literal', SYNTAX.bigint);
      } else if (
        typeof node.value === 'number' &&
        typeof node.raw === 'string' &&
        node.raw.includes('_')
      ) {
        reportSyntax(context, node, 'numeric separator', SYNTAX.separators);
      }
      break;
  }
}

/** The text of a string or template literal, with each `${}` left empty. */
function getStaticText(node: Node | undefined): string | undefined {
  if (node === undefined) {
    return undefined;
  }
  if (node.type === 'Literal' && typeof node.value === 'string') {
    return node.value;
  }
  if (node.type === 'TemplateLiteral') {
    let text = '';
    for (const quasi of node.quasis) {
      text += quasi.value.cooked ?? '';
    }
    return text;
  }
  return undefined;
}

function isTypeNode(node: Node): boolean {
  if (!node.type.startsWith('TS')) {
    return false;
  }
  // These wrap a value expression.
  return !(
    node.type === 'TSAsExpression' ||
    node.type === 'TSSatisfiesExpression' ||
    node.type === 'TSNonNullExpression' ||
    node.type === 'TSTypeAssertion' ||
    node.type === 'TSInstantiationExpression'
  );
}

function visit(context: Context, node: Node, path: Node[], functionDepth: number): void {
  if (isTypeNode(node)) {
    return;
  }
  checkSyntax(context, node, path, functionDepth);
  const next = [...path, node];
  const isFunction =
    node.type === 'FunctionDeclaration' ||
    node.type === 'FunctionExpression' ||
    node.type === 'ArrowFunctionExpression';
  const depth = isFunction ? functionDepth + 1 : functionDepth;

  switch (node.type) {
    case 'MemberExpression':
      checkMember(context, node, path);
      visit(context, node.object, next, depth);
      if (node.computed) {
        visit(context, node.property, next, depth);
      }
      return;
    case 'Identifier': {
      const parent = path[path.length - 1];
      // `typeof Foo` only tests the name.
      if (parent?.type === 'UnaryExpression' && parent.operator === 'typeof') {
        return;
      }
      checkGlobal(context, node, node.name, path);
      return;
    }
    case 'Property':
    case 'PropertyDefinition':
    case 'MethodDefinition':
    case 'AccessorProperty':
      if (node.computed) {
        visit(context, node.key, next, depth);
      }
      if (node.value) {
        visit(context, node.value, next, depth);
      }
      return;
    case 'LabeledStatement':
      visit(context, node.body, next, depth);
      return;
    case 'BreakStatement':
    case 'ContinueStatement':
    case 'MetaProperty':
    case 'PrivateIdentifier':
      return;
    case 'ImportDeclaration':
    case 'ExportAllDeclaration':
      return;
    case 'ExportNamedDeclaration':
      if (node.declaration) {
        visit(context, node.declaration, next, depth);
      }
      return;
    case 'NewExpression':
    case 'CallExpression':
      checkArguments(context, node, path);
      break;
    case 'ImportExpression':
      visit(context, node.source, next, depth);
      return;
    default:
      break;
  }

  for (const child of getChildren(node)) {
    visit(context, child, next, depth);
  }
}

function makeContext(
  file: string,
  source: string,
  floor: Floor,
  lineOffset: number,
  isBuilt: boolean,
): Context {
  return {
    file,
    floor,
    isBuilt,
    unsure: [],
    lineStarts: getLineStarts(source),
    lineOffset,
    imported: new Set(),
    declared: new Set(),
    violations: [],
  };
}

// Ignore comments

/**
 * Reads an ignore comment from the text between the comment marks. `start` and `end` are the offsets
 * of the whole comment in `source`.
 */
function readIgnore(
  source: string,
  text: string,
  start: number,
  end: number,
  file: string,
  lineOffset: number,
): Ignore | undefined {
  const match = IGNORE_COMMENT.exec(text);
  if (match === null) {
    return undefined;
  }
  // The comment is alone on its line, so a trailing comment does not hide the next line.
  const before = source.slice(source.lastIndexOf('\n', start - 1) + 1, start);
  const newline = source.indexOf('\n', end);
  const after = source.slice(end, newline === -1 ? source.length : newline);
  if (before.trim() !== '' || after.trim() !== '') {
    return undefined;
  }
  // The hidden line is the one after the line where the comment ends.
  const { line } = getPosition(getLineStarts(source), end);
  return { file, line: line + lineOffset + 1, reason: match[1] };
}

/** Drops the violations on the lines that the ignore comments hide. */
function applyIgnores(violations: Violation[], ignores: Ignore[]): Violation[] {
  const lines = new Set<number>();
  for (const ignore of ignores) {
    lines.add(ignore.line);
  }
  const kept: Violation[] = [];
  for (const violation of violations) {
    if (!lines.has(violation.line)) {
      kept.push(violation);
    }
  }
  return kept;
}

/**
 * Checks one JS or TS source. `lineOffset` shifts line numbers for a block inside a .brm file.
 * `isBuilt` marks a file of a build output, which may have unsure sites.
 */
export function checkScript(
  source: string,
  file: string,
  floor: Floor,
  lineOffset = 0,
  isBuilt = false,
): Result {
  const lang = file.endsWith('.js') || file.endsWith('.mjs') ? 'js' : 'ts';
  const result = parseSync(file.replace(/\.brm$/, '.ts'), source, { lang });
  const context = makeContext(file, source, floor, lineOffset, isBuilt);
  const fatal = result.errors.find((error) => error.severity === 'Error');
  if (fatal !== undefined) {
    return { violations: [], unsure: [], ignores: [], error: fatal.message };
  }
  const program = result.program as unknown as Node;
  context.declared = collectDeclared(program, context.imported);
  for (const statement of program.body as Node[]) {
    visit(context, statement, [program], 0);
  }
  // Only real comments count, not a string that holds the same text.
  const ignores: Ignore[] = [];
  for (const comment of result.comments) {
    if (comment.type !== 'Line') {
      continue;
    }
    const { value, start, end } = comment;
    const ignore = readIgnore(source, value, start, end, file, lineOffset);
    if (ignore !== undefined) {
      ignores.push(ignore);
    }
  }
  return {
    violations: applyIgnores(context.violations, ignores),
    unsure: applyIgnores(context.unsure, ignores),
    ignores,
  };
}

// CSS

const LENGTH_UNITS: Record<string, string> = {
  dvh: 'viewport_percentage_units_dynamic',
  dvw: 'viewport_percentage_units_dynamic',
  dvi: 'viewport_percentage_units_dynamic',
  dvb: 'viewport_percentage_units_dynamic',
  dvmin: 'viewport_percentage_units_dynamic',
  dvmax: 'viewport_percentage_units_dynamic',
  svh: 'viewport_percentage_units_small',
  svw: 'viewport_percentage_units_small',
  svi: 'viewport_percentage_units_small',
  svb: 'viewport_percentage_units_small',
  svmin: 'viewport_percentage_units_small',
  svmax: 'viewport_percentage_units_small',
  lvh: 'viewport_percentage_units_large',
  lvw: 'viewport_percentage_units_large',
  lvi: 'viewport_percentage_units_large',
  lvb: 'viewport_percentage_units_large',
  lvmin: 'viewport_percentage_units_large',
  lvmax: 'viewport_percentage_units_large',
  cqw: 'container_query_length_units',
  cqh: 'container_query_length_units',
  cqi: 'container_query_length_units',
  cqb: 'container_query_length_units',
  cqmin: 'container_query_length_units',
  cqmax: 'container_query_length_units',
  lh: 'lh',
  rlh: 'rlh',
  cap: 'cap',
  ic: 'ic',
  rcap: 'rcap',
  rch: 'rch',
  rex: 'rex',
  ric: 'ric',
  vb: 'vb',
  vi: 'vi',
};

function reportCss(
  file: string,
  floor: Floor,
  violations: Violation[],
  line: number,
  column: number,
  name: string,
  paths: string[],
): void {
  for (const path of paths) {
    const needs = missingIn(path, floor);
    if (needs === undefined) {
      continue;
    }
    if (needs.length > 0) {
      violations.push({ file, line, column, kind: 'css', name, feature: path, needs });
    }
    return;
  }
}

/** Checks one CSS source. `lineOffset` shifts line numbers for a `<style>` block inside a .brm file. */
export function checkCss(source: string, file: string, floor: Floor, lineOffset = 0): Result {
  const violations: Violation[] = [];
  let root: Root;
  let plain: string;
  try {
    // A `${...}` value of a .brm style is code. Swap it for a number that CSS accepts.
    plain = source.replace(/\$\{[^}]*\}/g, (text) => `0${text.replace(/[^\n]/g, '')}`);
    root = parseCss(plain, { from: file });
  } catch (error) {
    return { violations, unsure: [], ignores: [], error: (error as Error).message };
  }
  const ignores: Ignore[] = [];
  root.walk((node) => {
    if (node.type === 'comment') {
      const start = node.source?.start?.offset;
      const end = node.source?.end?.offset;
      if (start !== undefined && end !== undefined) {
        const ignore = readIgnore(plain, node.text, start, end, file, lineOffset);
        if (ignore !== undefined) {
          ignores.push(ignore);
        }
      }
      return;
    }
    const line = (node.source?.start?.line ?? 1) + lineOffset;
    const column = node.source?.start?.column ?? 1;
    const add = (name: string, paths: string[]): void => {
      reportCss(file, floor, violations, line, column, name, paths);
    };
    if (node.type === 'atrule') {
      add(`@${node.name}`, [`css.at-rules.${node.name}`]);
      return;
    }
    if (node.type === 'rule') {
      // Step 1: pseudo-classes and pseudo-elements. `:global()` and prefixed names are not in BCD.
      for (const match of node.selector.matchAll(/::?([a-zA-Z][\w-]*)/g)) {
        const name = match[1];
        if (name.startsWith('-')) {
          continue;
        }
        add(`:${name}`, [`css.selectors.${name}`]);
      }
      // Step 2: a rule inside a rule is CSS nesting.
      let ancestor = node.parent;
      while (ancestor !== undefined && ancestor.type !== 'root') {
        if (ancestor.type === 'rule') {
          add('nesting', ['css.selectors.nesting']);
          break;
        }
        ancestor = ancestor.parent;
      }
      return;
    }
    if (node.type === 'decl') {
      const prop = node.prop;
      if (!prop.startsWith('-')) {
        add(prop, [`css.properties.${prop}`]);
      }
      // Functions and units in the value.
      for (const match of node.value.matchAll(/([a-zA-Z][\w-]*)\(/g)) {
        const name = match[1].toLowerCase();
        add(`${name}()`, [`css.types.color.${name}`, `css.types.${name}`]);
      }
      for (const match of node.value.matchAll(/\d(?:\.\d+)?([a-zA-Z]+)\b/g)) {
        const unit = match[1];
        const key = LENGTH_UNITS[unit] ?? (unit === 'Q' ? 'Q' : undefined);
        if (key !== undefined) {
          add(`unit ${unit}`, [`css.types.length.${key}`]);
        }
      }
    }
  });
  return { violations: applyIgnores(violations, ignores), unsure: [], ignores };
}

// Files

interface Block {
  kind: 'script' | 'style';
  source: string;
  lineOffset: number;
  skip: boolean;
}

/** Splits a .brm file into its `<script>` and `<style>` blocks. */
export function getBlocks(source: string): Block[] {
  const blocks: Block[] = [];
  for (const match of source.matchAll(/<(script|style)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const body = match[3];
    const bodyStart = (match.index ?? 0) + match[0].indexOf('>') + 1;
    const before = source.slice(0, bodyStart);
    let lineOffset = 0;
    for (let index = 0; index < before.length; index++) {
      if (before.charCodeAt(index) === 10) {
        lineOffset++;
      }
    }
    // A preprocessed style (`lang="scss"`) is not plain CSS.
    const skip = match[1] === 'style' && /\blang\s*=/.test(match[2]);
    blocks.push({ kind: match[1] as 'script' | 'style', source: body, lineOffset, skip });
  }
  return blocks;
}

function listFiles(folder: string, accept: (path: string) => boolean): string[] {
  const files: string[] = [];
  if (!existsSync(folder)) {
    return files;
  }
  for (const entry of readdirSync(folder, { recursive: true, encoding: 'utf8' })) {
    const path = join(folder, entry);
    if (!entry.includes('node_modules') && statSync(path).isFile() && accept(path)) {
      files.push(path);
    }
  }
  return files.toSorted();
}

function resolveImport(from: string, specifier: string): string | undefined {
  const base = resolve(dirname(from), specifier);
  for (const candidate of [base, `${base}.ts`, base.replace(/\.js$/, '.ts')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return undefined;
}

/** Lists the runtime files that the browser loads, from the entry modules and their imports. */
export function getRuntimeFiles(root = ROOT): string[] {
  const runtime = join(root, 'packages/brumate/src/runtime');
  const seen = new Set<string>();
  const queue: string[] = [];
  for (const name of BROWSER_ROOTS) {
    const path = join(runtime, name);
    if (existsSync(path)) {
      queue.push(path);
    }
  }
  while (queue.length > 0) {
    const file = queue.pop()!;
    if (seen.has(file)) {
      continue;
    }
    seen.add(file);
    const source = readFileSync(file, 'utf8');
    // Type-only imports and exports are gone from the shipped code.
    const specifiers: string[] = [];
    for (const match of source.matchAll(
      /^(?:import|export)\s+(?!type\b)[^;]*?\sfrom\s*['"](\.[^'"]+)['"]/gm,
    )) {
      specifiers.push(match[1]);
    }
    for (const match of source.matchAll(/\bimport\(\s*['"](\.[^'"]+)['"]/g)) {
      specifiers.push(match[1]);
    }
    for (const specifier of specifiers) {
      const target = resolveImport(file, specifier);
      if (target !== undefined && target.startsWith(runtime) && !seen.has(target)) {
        queue.push(target);
      }
    }
  }
  return [...seen].toSorted();
}

export interface Scan {
  file: string;
  area: 'shipped' | 'dev' | 'built';
}

function isDevFile(path: string): boolean {
  const name = path.split('/').pop() ?? '';
  return path.includes('/devtools-panel/') || name.startsWith('devtools');
}

function isUiSource(path: string): boolean {
  if (/\.(stories|test)\.ts$/.test(path) || path.endsWith('.d.ts')) {
    return false;
  }
  return /\.(ts|css|brm)$/.test(path);
}

/** Lists the files to scan, with their area. */
export function getScans(root = ROOT, dists: string[] = []): Scan[] {
  const scans: Scan[] = [];
  // Runtime files that the browser loads. Devtools files are the dev class.
  const runtime = getRuntimeFiles(root);
  const reachedDevtools = new Set(runtime);
  const runtimeFolder = join(root, 'packages/brumate/src/runtime');
  for (const file of listFiles(runtimeFolder, (path) => isDevFile(path) && path.endsWith('.ts'))) {
    reachedDevtools.add(file);
  }
  for (const file of [...reachedDevtools].toSorted()) {
    scans.push({ file, area: isDevFile(file) ? 'dev' : 'shipped' });
  }
  // @brumate/ui
  const ui = join(root, 'packages/ui/src');
  for (const file of listFiles(ui, isUiSource)) {
    scans.push({ file, area: 'shipped' });
  }
  // Build output
  for (const dist of dists) {
    const files = listFiles(resolve(dist), (path) => /\.(js|mjs)$/.test(path));
    // A wrong path would pass as a clean build.
    if (files.length === 0) {
      throw new Error(`No .js or .mjs file is in ${dist}.`);
    }
    for (const file of files) {
      scans.push({ file, area: 'built' });
    }
  }
  return scans;
}

export interface Report {
  scanned: number;
  skipped: { file: string; reason: string }[];
  shipped: Violation[];
  built: Violation[];
  unsure: Violation[];
  dependencies: Violation[];
  dev: Violation[];
  ignores: Ignore[];
}

/** Scans every file and groups the violations by area. */
export function scanAll(scans: Scan[], floor: Floor, root = ROOT): Report {
  const summary: Report = {
    scanned: 0,
    skipped: [],
    shipped: [],
    built: [],
    unsure: [],
    dependencies: [],
    dev: [],
    ignores: [],
  };
  for (const scan of scans) {
    const source = readFileSync(scan.file, 'utf8');
    const name = relative(root, scan.file) || scan.file;
    const found: Violation[] = [];
    const run = (result: Result, label: string): void => {
      if (result.error !== undefined) {
        summary.skipped.push({ file: label, reason: result.error });
      }
      found.push(...result.violations);
      summary.unsure.push(...result.unsure);
      summary.ignores.push(...result.ignores);
    };
    if (scan.file.endsWith('.brm')) {
      for (const block of getBlocks(source)) {
        if (block.skip) {
          summary.skipped.push({ file: name, reason: 'style with a lang attribute' });
          continue;
        }
        if (block.kind === 'script') {
          run(checkScript(block.source, name, floor, block.lineOffset), name);
        } else {
          run(checkCss(block.source, name, floor, block.lineOffset), name);
        }
      }
    } else if (scan.file.endsWith('.css')) {
      run(checkCss(source, name, floor), name);
    } else {
      run(checkScript(source, name, floor, 0, scan.area === 'built'), name);
    }
    summary.scanned++;
    // One use can match a member and its receiver at the same place. Keep the first.
    const places = new Set<string>();
    for (const violation of found) {
      violation.file = name;
      const place = `${violation.line}:${violation.column}:${violation.kind}`;
      if (violation.kind === 'api' && places.has(place)) {
        continue;
      }
      places.add(place);
      if (scan.area === 'built' && isDependencyGuarded(violation)) {
        summary.dependencies.push(violation);
      } else {
        summary[scan.area].push(violation);
      }
    }
  }
  return summary;
}

// Built output holds dependencies. Seroval reads `Temporal` only when its Temporal feature flag is
// on, and `Error.stackTraceLimit` only after `typeof` says it is a number. A flag or a check on a
// variable is not a guard of this script, so these are listed apart and do not set the exit code.
function isDependencyGuarded(violation: Violation): boolean {
  return (
    violation.feature.startsWith('javascript.builtins.Temporal') ||
    violation.feature === 'javascript.builtins.Error.stackTraceLimit'
  );
}

/** True when a report must set the exit code. */
export function hasViolations(result: Report): boolean {
  return result.shipped.length > 0 || result.built.length > 0;
}

function formatViolation(violation: Violation): string {
  const needs = violation.needs.map((need) => `${need.browser} ${need.first}`).join(', ');
  const place = `${violation.file}:${violation.line}:${violation.column}`;
  return `  ${place}  [${violation.kind}] ${violation.name}  (${violation.feature}; first in ${needs})`;
}

function printGroup(title: string, violations: Violation[]): void {
  console.log(`${title}: ${violations.length}`);
  for (const violation of violations) {
    console.log(formatViolation(violation));
  }
}

function main(): void {
  const args = process.argv.slice(2);
  const dists: string[] = [];
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--dist' || args[index].startsWith('--dist=')) {
      const folder = args[index].slice('--dist='.length) || args[++index];
      if (folder === undefined) {
        throw new Error('--dist needs a folder.');
      }
      dists.push(folder);
    }
  }
  const query = readQuery();
  const floor = loadFloor(query);
  const scans = getScans(ROOT, dists);
  if (args.includes('--files')) {
    for (const scan of scans) {
      console.log(`${scan.area}  ${relative(ROOT, scan.file)}`);
    }
    for (const ignore of scanAll(scans, floor).ignores) {
      console.log(`ignore  ${ignore.file}:${ignore.line}  ${ignore.reason}`);
    }
    return;
  }
  const result = scanAll(scans, floor);
  if (args.includes('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const floorText = [...floor]
      .map(([browser, version]) => `${browser} ${version.join('.')}`)
      .join(', ');
    console.log(`query: ${query}`);
    console.log(`floor: ${floorText}`);
    console.log(`scanned ${result.scanned} files, skipped ${result.skipped.length} blocks`);
    for (const skipped of result.skipped) {
      console.log(`  skipped ${skipped.file}: ${skipped.reason}`);
    }
    printGroup('shipped violations', result.shipped);
    if (dists.length > 0) {
      printGroup('built output violations', result.built);
      printGroup(
        'built output, unsure: an ARIA name on a receiver that may be a plain object',
        result.unsure,
      );
      printGroup('built output, guarded by a flag in a dependency (seroval)', result.dependencies);
    }
    printGroup('dev-only violations (devtools)', result.dev);
  }
  if (hasViolations(result)) {
    process.exitCode = 1;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
