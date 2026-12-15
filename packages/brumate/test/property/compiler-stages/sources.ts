import * as fc from 'fast-check';
import type { ResolveModule } from '../../../src/modules.ts';

/**
 * Generator of valid `.brm` sources for the stage properties. It covers props, signals, memos,
 * functions, effects, module scripts, reactive modules, events, `$bind`, child components,
 * `#template`, `#if`, `#for`, `#try` and `#loading`. Names come from fixed lists, so a source never
 * declares a name twice.
 */

const numNames = ['a', 'b', 'c', 'd'] as const;
const memoNames = ['m', 'n', 'o'] as const;
const listNames = ['xs', 'ys'] as const;
const propNames = ['p', 'q'] as const;

export interface MemoSpec {
  name: string;
  /** `memo` is `$memo(...)`. `plain` is a `const` that reads signals. */
  kind: 'memo' | 'plain';
  /** Names read by the sum that the memo is. Each is declared before the memo. */
  reads: string[];
}

export type Trigger = 'visible' | 'idle' | 'load' | undefined;

export type NodeSpec =
  | { kind: 'text'; read: string }
  | { kind: 'button'; num: string; handler: 'inline' | 'function' | 'method' }
  | { kind: 'class'; read: string }
  | { kind: 'if'; read: string; consequent: NodeSpec[]; elseIf?: NodeSpec[]; otherwise: NodeSpec[] }
  | { kind: 'for'; list: string; withIndex: boolean; body: NodeSpec[]; otherwise: NodeSpec[] }
  | { kind: 'repeat'; withItem: boolean; body: NodeSpec[]; otherwise: NodeSpec[] }
  | { kind: 'switch'; read: string; cases: NodeSpec[][]; fallback: NodeSpec[] }
  | { kind: 'key'; read: string; body: NodeSpec[] }
  | { kind: 'portal'; body: NodeSpec[] }
  | { kind: 'head'; read: string }
  | { kind: 'client'; trigger: Trigger; body: NodeSpec[]; fallback: NodeSpec[] }
  | { kind: 'defer'; trigger: Trigger; body: NodeSpec[]; fallback: NodeSpec[] }
  | { kind: 'offscreen'; read: string; body: NodeSpec[] }
  | { kind: 'reveal'; options: string[]; body: NodeSpec[] }
  | { kind: 'bareLoading'; body: NodeSpec[]; fallback: NodeSpec[] }
  | { kind: 'ref' }
  | { kind: 'save' }
  | { kind: 'try'; body: NodeSpec[]; caught: NodeSpec[] }
  | { kind: 'loading'; body: NodeSpec[]; fallback: NodeSpec[] }
  | { kind: 'template'; read: string }
  | { kind: 'bind'; target: 'text' | 'child' }
  | { kind: 'child'; withChildren: boolean; read: string }
  | { kind: 'spread' };

export interface SourceSpec {
  moduleScript: boolean;
  props: string[];
  restProps: boolean;
  nums: string[];
  hasText: boolean;
  lists: string[];
  memos: MemoSpec[];
  /** True when the script holds `const user = $memo(load(a))`. */
  async: boolean;
  /** True when the script calls a function of a reactive module. */
  reactiveModule: boolean;
  /** Which functions the script declares. */
  functions: Array<'bump' | 'setText' | 'append'>;
  /** Names that one effect reads. */
  effect: string[];
  style: boolean;
  /** `let el = $signal<HTMLButtonElement>()`, which `ref=$bind(el)` fills. */
  hasRef: boolean;
  /** A `$client` callback that reads a signal. */
  clientFn: boolean;
  /** An async `'use server'` function that markup calls. */
  serverFn: boolean;
  /** `const g = $gate(a, ...)`, which markup reads. */
  gate: boolean;
  body: NodeSpec[];
}

/** The module that `./counter.brm.ts` stands for. */
export const counterModule = `import { $memo, $signal } from 'brumate/signals';

export function counter(start: number) {
  let count = $signal(start);
  const double = $memo(count * 2);
  return { count, double, increment: () => count++ };
}
`;

/** Resolves the one reactive module that sources import. */
export const resolveModule: ResolveModule = (specifier, importer) => {
  if (specifier === './counter.brm.ts') {
    return { path: importer.replace(/[^/]*$/, 'counter.brm.ts'), source: counterModule };
  }
  return undefined;
};

/** Names that markup may read as numbers or text. */
function readableNames(spec: SourceSpec): string[] {
  return [
    ...spec.props,
    ...spec.nums,
    ...spec.memos.map((memo) => memo.name),
    ...(spec.hasText ? ['s'] : []),
  ];
}

/** The handler that the script can offer: a function or a module method needs its declaration. */
function availableHandler(
  spec: Pick<SourceSpec, 'functions' | 'reactiveModule'>,
  wanted: 'inline' | 'function' | 'method',
): 'inline' | 'function' | 'method' {
  if (wanted === 'function' && !spec.functions.includes('bump')) {
    return 'inline';
  }
  if (wanted === 'method' && !spec.reactiveModule) {
    return 'inline';
  }
  return wanted;
}

/** The depth of the markup of a component. Only the top level holds `#defer`. */
const topDepth = 3;

function arbitraryNodes(
  spec: Pick<
    SourceSpec,
    'functions' | 'async' | 'nums' | 'hasText' | 'lists' | 'reactiveModule' | 'hasRef' | 'serverFn'
  >,
  names: string[],
  numeric: string[],
  depth: number,
  loops: number,
): fc.Arbitrary<NodeSpec[]> {
  const read = fc.constantFrom(...names);
  const num = fc.constantFrom(...numeric);
  const text = read.map((name): NodeSpec => ({ kind: 'text', read: name }));
  const leaves: fc.Arbitrary<NodeSpec>[] = [
    text,
    text,
    fc
      .record({
        num: fc.constantFrom(...spec.nums),
        handler: fc.constantFrom('inline', 'function', 'method'),
      })
      .map(({ num: target, handler }): NodeSpec => ({
        kind: 'button',
        num: target,
        handler: availableHandler(spec, handler),
      })),
    read.map((name): NodeSpec => ({ kind: 'class', read: name })),
    read.map((name): NodeSpec => ({ kind: 'template', read: name })),
    fc.constant<NodeSpec>({ kind: 'spread' }),
    fc
      .record({ withChildren: fc.boolean(), read: read })
      .map((child): NodeSpec => ({ kind: 'child', ...child })),
  ];
  if (spec.hasText) {
    leaves.push(fc.constantFrom<NodeSpec>({ kind: 'bind', target: 'text' }));
  }
  leaves.push(fc.constantFrom<NodeSpec>({ kind: 'bind', target: 'child' }));
  leaves.push(read.map((name): NodeSpec => ({ kind: 'head', read: name })));
  if (spec.hasRef) {
    leaves.push(fc.constant<NodeSpec>({ kind: 'ref' }));
  }
  if (spec.serverFn) {
    leaves.push(fc.constant<NodeSpec>({ kind: 'save' }));
  }
  const width = depth >= 2 ? 2 : 3;
  if (depth === 0) {
    return fc.array(fc.oneof(...leaves), { minLength: 1, maxLength: 3 });
  }
  const inner = arbitraryNodes(spec, names, numeric, depth - 1, loops);
  const trigger = fc.constantFrom<Trigger>(undefined, 'visible', 'idle', 'load');
  const maybe = fc.oneof(fc.constant<NodeSpec[]>([]), inner);
  const alternatives: fc.Arbitrary<NodeSpec>[] = [
    ...leaves,
    fc
      .record({
        read: num,
        consequent: inner,
        elseIf: fc.oneof(fc.constant(undefined), inner),
        otherwise: fc.oneof(fc.constant<NodeSpec[]>([]), inner),
      })
      .map((node): NodeSpec => ({ kind: 'if', ...node })),
    fc.record({ body: inner, caught: inner }).map((node): NodeSpec => ({ kind: 'try', ...node })),
  ];
  if (spec.lists.length > 0 && loops < 2) {
    const body = arbitraryNodes(spec, names, numeric, depth - 1, loops + 1);
    alternatives.push(
      fc
        .record({
          list: fc.constantFrom(...spec.lists),
          withIndex: fc.boolean(),
          body,
          otherwise: maybe,
        })
        .map((node): NodeSpec => ({ kind: 'for', ...node })),
    );
  }
  if (loops < 2) {
    const body = arbitraryNodes(spec, names, numeric, depth - 1, loops + 1);
    alternatives.push(
      fc
        .record({ withItem: fc.boolean(), body, otherwise: maybe })
        .map((node): NodeSpec => ({ kind: 'repeat', ...node })),
    );
  }
  alternatives.push(
    fc
      .record({
        read: num,
        cases: fc.array(inner, { minLength: 1, maxLength: 2 }),
        fallback: maybe,
      })
      .map((node): NodeSpec => ({ kind: 'switch', ...node })),
    fc.record({ read: num, body: inner }).map((node): NodeSpec => ({ kind: 'key', ...node })),
    fc.record({ body: inner }).map((node): NodeSpec => ({ kind: 'portal', ...node })),
    fc.record({ read: num, body: inner }).map((node): NodeSpec => ({ kind: 'offscreen', ...node })),
    fc
      .record({
        options: fc.subarray(["'sequential'", 'collapsed']),
        body: inner,
      })
      .map((node): NodeSpec => ({ kind: 'reveal', ...node })),
  );
  const clientBody = arbitraryNodes(spec, names, numeric, depth - 1, loops);
  alternatives.push(
    fc
      .record({ trigger, body: clientBody, fallback: maybe })
      .map((node): NodeSpec => ({ kind: 'client', ...node })),
  );
  // A `#defer` block cannot be in markup that the browser renders, so it stays at the top level.
  if (depth === topDepth) {
    alternatives.push(
      fc
        .record({ trigger, body: inner, fallback: maybe })
        .map((node): NodeSpec => ({ kind: 'defer', ...node })),
    );
  }
  if (spec.async) {
    alternatives.push(
      fc
        .record({ body: inner, fallback: inner })
        .map((node): NodeSpec => ({ kind: 'loading', ...node })),
    );
  }
  alternatives.push(
    fc
      .record({ body: inner, fallback: maybe })
      .map((node): NodeSpec => ({ kind: 'bareLoading', ...node })),
  );
  return fc.array(fc.oneof(...alternatives), { minLength: 1, maxLength: width });
}

/** The specs of valid sources. */
export function arbitrarySpec(): fc.Arbitrary<SourceSpec> {
  return fc
    .record({
      moduleScript: fc.boolean(),
      props: fc.subarray([...propNames]),
      restProps: fc.boolean(),
      numCount: fc.integer({ min: 1, max: numNames.length }),
      hasText: fc.boolean(),
      listCount: fc.integer({ min: 0, max: listNames.length }),
      memoCount: fc.integer({ min: 0, max: memoNames.length }),
      async: fc.boolean(),
      reactiveModule: fc.boolean(),
      functions: fc.subarray(['bump', 'setText', 'append'] as const),
      style: fc.boolean(),
      hasRef: fc.boolean(),
      clientFn: fc.boolean(),
      serverFn: fc.boolean(),
      gate: fc.boolean(),
    })
    .chain((base) => {
      const nums = numNames.slice(0, base.numCount);
      const lists = listNames.slice(0, base.listCount);
      // `setText` writes `s` and `append` writes `xs`, so they need those declarations.
      const functions = base.functions.filter(
        (name) =>
          name === 'bump' ||
          (name === 'setText' && base.hasText) ||
          (name === 'append' && lists.length > 0),
      );
      // Each memo reads names that come before it, so no memo reads itself.
      const memoSpecs: fc.Arbitrary<MemoSpec>[] = [];
      let before: string[] = [...base.props, ...nums];
      for (const name of memoNames.slice(0, base.memoCount)) {
        const visible = before;
        memoSpecs.push(
          fc
            .record({
              kind: fc.constantFrom('memo', 'plain'),
              reads: fc.subarray(visible, { minLength: 1, maxLength: Math.min(3, visible.length) }),
            })
            .map(({ kind, reads }): MemoSpec => ({ name, kind, reads })),
        );
        before = [...before, name];
      }
      const partial = {
        ...base,
        nums: [...nums],
        lists: [...lists],
        functions,
        memos: [] as MemoSpec[],
      };
      return fc.record({
        memos: fc.tuple(...memoSpecs),
        effect: fc
          .tuple(fc.constantFrom(...nums), fc.subarray(before))
          .map(([first, rest]) => [first, ...rest.filter((name) => name !== first)].slice(0, 3)),
        body: arbitraryNodes(
          partial,
          [...before, ...(base.hasText ? ['s'] : [])],
          before,
          topDepth,
          0,
        ),
        moduleScript: fc.constant(base.moduleScript),
        props: fc.constant(base.props),
        restProps: fc.constant(base.restProps && base.props.length > 0),
        nums: fc.constant(partial.nums),
        hasText: fc.constant(base.hasText),
        lists: fc.constant(partial.lists),
        async: fc.constant(base.async),
        reactiveModule: fc.constant(base.reactiveModule),
        functions: fc.constant(functions),
        style: fc.constant(base.style),
        hasRef: fc.constant(base.hasRef),
        clientFn: fc.constant(base.clientFn),
        serverFn: fc.constant(base.serverFn),
        gate: fc.constant(base.gate),
      });
    });
}

/** The `#else` part of a block, when it has a body. */
function printElse(spec: SourceSpec, body: NodeSpec[], indent: string, loop: number): string[] {
  if (body.length === 0) {
    return [];
  }
  return [`${indent}} #else {`, ...printNodes(spec, body, `${indent}  `, loop)];
}

function printNodes(spec: SourceSpec, nodes: NodeSpec[], indent: string, loop: number): string[] {
  const lines: string[] = [];
  for (const node of nodes) {
    switch (node.kind) {
      case 'text':
        lines.push(`${indent}<p>{${node.read}}</p>`);
        break;
      case 'button': {
        const handlers = { inline: `(() => ${node.num}++)`, function: 'bump', method: 'increment' };
        const handler = handlers[node.handler];
        lines.push(`${indent}<button onClick=${handler}>{${node.num}}</button>`);
        break;
      }
      case 'class':
        lines.push(`${indent}<span class={ on: ${node.read} }>{${node.read}}</span>`);
        break;
      case 'if':
        lines.push(`${indent}#if (${node.read} > 3) {`);
        lines.push(...printNodes(spec, node.consequent, `${indent}  `, loop));
        if (node.elseIf) {
          lines.push(`${indent}} #else if (${node.read} < 1) {`);
          lines.push(...printNodes(spec, node.elseIf, `${indent}  `, loop));
        }
        if (node.otherwise.length > 0) {
          lines.push(`${indent}} #else {`);
          lines.push(...printNodes(spec, node.otherwise, `${indent}  `, loop));
        }
        lines.push(`${indent}}`);
        break;
      case 'for': {
        const item = `item${loop}`;
        const index = node.withIndex ? `, index${loop}` : '';
        lines.push(`${indent}#for (${item}${index} of ${node.list} by ${item}) {`);
        lines.push(`${indent}  <li>{${item}}${node.withIndex ? `{index${loop}}` : ''}</li>`);
        lines.push(...printNodes(spec, node.body, `${indent}  `, loop + 1));
        lines.push(...printElse(spec, node.otherwise, indent, loop));
        lines.push(`${indent}}`);
        break;
      }
      case 'repeat': {
        const item = `rep${loop}`;
        lines.push(`${indent}#repeat (${node.withItem ? `${item} of ` : ''}2) {`);
        lines.push(`${indent}  <li>${node.withItem ? `{${item}}` : 'r'}</li>`);
        lines.push(...printNodes(spec, node.body, `${indent}  `, loop + 1));
        lines.push(...printElse(spec, node.otherwise, indent, loop));
        lines.push(`${indent}}`);
        break;
      }
      case 'switch':
        lines.push(`${indent}#switch {`);
        for (const [index, body] of node.cases.entries()) {
          lines.push(`${indent}  #case (${node.read} === ${index}) {`);
          lines.push(...printNodes(spec, body, `${indent}    `, loop));
          lines.push(`${indent}  }`);
        }
        if (node.fallback.length > 0) {
          lines.push(`${indent}  #default {`);
          lines.push(...printNodes(spec, node.fallback, `${indent}    `, loop));
          lines.push(`${indent}  }`);
        }
        lines.push(`${indent}}`);
        break;
      case 'key':
        lines.push(`${indent}#key (${node.read}) {`);
        lines.push(...printNodes(spec, node.body, `${indent}  `, loop));
        lines.push(`${indent}}`);
        break;
      case 'portal':
        lines.push(`${indent}#portal {`);
        lines.push(...printNodes(spec, node.body, `${indent}  `, loop));
        lines.push(`${indent}}`);
        break;
      case 'head':
        lines.push(`${indent}#head {`);
        lines.push(`${indent}  <meta name="d" content=(String(${node.read}))>`);
        lines.push(`${indent}}`);
        break;
      case 'client':
      case 'defer': {
        const trigger = node.trigger === undefined ? '' : ` ('${node.trigger}')`;
        lines.push(`${indent}#${node.kind}${trigger} {`);
        lines.push(...printNodes(spec, node.body, `${indent}  `, loop));
        lines.push(...printElse(spec, node.fallback, indent, loop));
        lines.push(`${indent}}`);
        break;
      }
      case 'offscreen':
        lines.push(`${indent}#offscreen (${node.read} > 3) {`);
        lines.push(...printNodes(spec, node.body, `${indent}  `, loop));
        lines.push(`${indent}}`);
        break;
      case 'reveal':
        lines.push(
          `${indent}#reveal${node.options.length > 0 ? ` (${node.options.join(', ')})` : ''} {`,
        );
        lines.push(...printNodes(spec, node.body, `${indent}  `, loop));
        lines.push(`${indent}}`);
        break;
      case 'bareLoading':
        lines.push(`${indent}#loading {`);
        lines.push(...printNodes(spec, node.body, `${indent}  `, loop));
        lines.push(...printElse(spec, node.fallback, indent, loop));
        lines.push(`${indent}}`);
        break;
      case 'ref':
        lines.push(`${indent}<button ref=$bind(el)>ref</button>`);
        break;
      case 'save':
        lines.push(`${indent}<button onClick=(() => save(${spec.nums[0]!}))>save</button>`);
        break;
      case 'try':
        lines.push(`${indent}#try {`);
        lines.push(...printNodes(spec, node.body, `${indent}  `, loop));
        lines.push(`${indent}} #catch (error) {`);
        lines.push(`${indent}  <p class="caught">{String(error)}</p>`);
        lines.push(...printNodes(spec, node.caught, `${indent}  `, loop));
        lines.push(`${indent}}`);
        break;
      case 'loading':
        lines.push(`${indent}#loading (user) {`);
        lines.push(`${indent}  <p>{user.name}</p>`);
        lines.push(...printNodes(spec, node.body, `${indent}  `, loop));
        lines.push(`${indent}} #else {`);
        lines.push(`${indent}  <p>loading</p>`);
        lines.push(...printNodes(spec, node.fallback, `${indent}  `, loop));
        lines.push(`${indent}}`);
        break;
      case 'template':
        lines.push(`${indent}<div>{row(${node.read})}</div>`);
        break;
      case 'bind':
        lines.push(
          node.target === 'text'
            ? `${indent}<input aria-label="bound" value=$bind(s)>`
            : `${indent}<Child on=$bind(${spec.nums[0]!}) />`,
        );
        break;
      case 'child':
        lines.push(
          node.withChildren
            ? `${indent}<Child value=${node.read}><b>{${node.read}}</b></Child>`
            : `${indent}<Child value=${node.read} />`,
        );
        break;
      case 'spread':
        lines.push(
          spec.restProps
            ? `${indent}<p {...rest}>spread</p>`
            : `${indent}<p {...{ id: 'x' }}>spread</p>`,
        );
        break;
    }
  }
  return lines;
}

export interface PrintOptions {
  /** Order of the signal declarations, as indexes of `spec.nums`. */
  numOrder?: number[];
  /** Order of the function declarations, as indexes of `spec.functions`. */
  functionOrder?: number[];
}

function reorder<T>(items: T[], order: number[] | undefined): T[] {
  if (order === undefined) {
    return items;
  }
  const result: T[] = [];
  for (const index of order) {
    result.push(items[index]!);
  }
  return result;
}

/** Prints the `.brm` source of a spec. */
export function printSpec(spec: SourceSpec, options: PrintOptions = {}): string {
  const imports = new Set<string>(['$effect', '$signal']);
  if (spec.props.length > 0) {
    imports.add('$props');
  }
  if (spec.memos.some((memo) => memo.kind === 'memo') || spec.async) {
    imports.add('$memo');
  }
  const script: string[] = [
    `import { ${[...imports].toSorted().join(', ')} } from 'brumate/signals';`,
  ];
  script.push("import Child from './Child.brm';");
  if (spec.async) {
    script.push("import { load } from './data.ts';");
  }
  if (spec.reactiveModule) {
    script.push("import { counter } from './counter.brm.ts';");
  }
  script.push('');
  if (spec.props.length > 0) {
    const shape = spec.props.map((name) => `${name}: number`).join('; ');
    const rest = spec.restProps ? ', ...rest' : '';
    script.push(`const { ${spec.props.join(', ')}${rest} } = $props<{ ${shape} }>();`);
  }
  const nums = reorder(spec.nums, options.numOrder);
  for (const name of nums) {
    script.push(`let ${name} = $signal(${name.charCodeAt(0) - 96});`);
  }
  if (spec.hasText) {
    script.push("let s = $signal('x');");
  }
  for (const name of spec.lists) {
    script.push(`let ${name} = $signal<number[]>([1, 2, 3]);`);
  }
  for (const memo of spec.memos) {
    const sum = memo.reads.join(' + ');
    script.push(
      memo.kind === 'memo' ? `const ${memo.name} = $memo(${sum});` : `const ${memo.name} = ${sum};`,
    );
  }
  if (spec.async) {
    script.push(`const user = $memo(load(${spec.nums[0]!}));`);
  }
  if (spec.reactiveModule) {
    script.push(`const { count, double, increment } = counter(${spec.nums[0]!});`);
  }
  if (spec.hasRef) {
    script.push('let el = $signal<HTMLButtonElement>();');
  }
  if (spec.gate) {
    script.push(`const g = $gate(${spec.nums[0]!}, (prev, next) => next > prev);`);
  }
  if (spec.serverFn) {
    script.push(
      'async function save(value: number) {',
      "  'use server';",
      '  await db.save(value);',
      '}',
    );
  }
  if (spec.clientFn) {
    script.push(`$client(() => {`, `  console.log(${spec.nums[0]!});`, "}, 'load');");
  }
  const bodies: Record<string, string[]> = {
    bump: [`function bump() {`, `  ${spec.nums[0]!} = ${spec.nums[0]!} + 1;`, '}'],
    setText: ['function setText(next: string) {', '  s = next;', '}'],
    append: ['function append() {', `  ${spec.lists[0]!} = [...${spec.lists[0]!}, 9];`, '}'],
  };
  for (const name of reorder(spec.functions, options.functionOrder)) {
    script.push(...bodies[name]!);
  }
  if (spec.nums.length > 0) {
    script.push('$effect(() => {');
    script.push('  const log = ((globalThis as any).propertyLog ??= []);');
    script.push(`  log.push(${spec.effect.join(' + ')});`);
    script.push('});');
  }
  const scriptLines = script;

  const markup: string[] = [];
  for (const name of spec.nums) {
    markup.push(`<button class="inc-${name}" onClick=(() => ${name}++)>{${name}}</button>`);
  }
  if (spec.hasText) {
    const write = spec.functions.includes('setText')
      ? 'setText(event.currentTarget.value)'
      : '(s = event.currentTarget.value)';
    markup.push(`<input class="text" aria-label="text" value=s onInput=((event) => ${write})>`);
  }
  markup.push(`#template row(value: number) {`, '  <i>{value}</i>', '}');
  if (spec.functions.includes('append')) {
    markup.push('<button class="append" onClick=append>Add</button>');
  }
  const declared = readableNames(spec);
  markup.push(`<p class="all">${declared.map((name) => `{${name}}`).join(' ')}</p>`);
  for (const name of spec.lists) {
    markup.push(`<ul>#for (v of ${name} by v) {<li>{v}</li>}</ul>`);
  }
  if (spec.reactiveModule) {
    markup.push('<p class="ctr">{count}:{double}</p>');
  }
  if (spec.moduleScript) {
    markup.push('<p class="limit">{twice(limit)}</p>');
  }
  if (spec.gate) {
    markup.push('<p class="gate">{g}</p>');
  }
  markup.push(...printNodes(spec, spec.body, '', 0));
  // Each compile-time function that the source calls must be imported.
  const used = new Set(imports);
  const text = [...scriptLines.slice(1), ...markup].join('\n');
  for (const name of ['$bind', '$client', '$gate']) {
    if (text.includes(`${name}(`)) {
      used.add(name);
    }
  }
  scriptLines[0] = `import { ${[...used].toSorted().join(', ')} } from 'brumate/signals';`;
  const parts: string[] = [];
  if (spec.moduleScript) {
    parts.push(
      '<script module>',
      '  export const limit = 3;',
      '  export function twice(n: number) {',
      '    return n * 2;',
      '  }',
      '</script>',
      '',
    );
  }
  parts.push(
    `<script>\n${scriptLines.map((line) => (line ? `  ${line}` : line)).join('\n')}\n</script>\n`,
  );
  parts.push(markup.join('\n'));
  if (spec.style) {
    parts.push('', '<style>', '  .all {', '    color: red;', '  }', '</style>');
  }
  return `${parts.join('\n')}\n`;
}

/** Valid sources. */
export function arbitrarySource(): fc.Arbitrary<string> {
  return arbitrarySpec().map((spec) => printSpec(spec));
}
