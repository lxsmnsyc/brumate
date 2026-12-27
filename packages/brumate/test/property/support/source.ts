import * as fc from 'fast-check';

/** A name that the generator may declare. Fixed lists keep the sources short and unique. */
const stateNames = ['a', 'b', 'c', 'd'] as const;
const memoNames = ['m', 'n', 'o'] as const;
const listNames = ['xs', 'ys'] as const;
const propNames = ['p', 'q'] as const;

export interface StateSpec {
  name: string;
  value: number;
}

export interface MemoSpec {
  name: string;
  /** Names read by the sum that the memo is. Each is declared before the memo. */
  reads: string[];
}

export interface ListSpec {
  name: string;
  items: number[];
}

/** Markup of a component. */
export type NodeSpec =
  | { kind: 'text'; read: string }
  | { kind: 'if'; read: string; consequent: NodeSpec[]; otherwise: NodeSpec[] }
  | { kind: 'for'; list: string };

export interface ComponentSpec {
  props: string[];
  states: StateSpec[];
  memos: MemoSpec[];
  lists: ListSpec[];
  /** Names that one effect reads. The effect pushes the sum to `globalThis.propertyLog`. */
  effect: string[];
  body: NodeSpec[];
}

/** Names that markup may read before the item name of a loop is in scope. */
function readable(spec: Pick<ComponentSpec, 'props' | 'states' | 'memos'>): string[] {
  return [
    ...spec.props,
    ...spec.states.map((state) => state.name),
    ...spec.memos.map((memo) => memo.name),
  ];
}

function arbitraryNodes(names: string[], lists: string[], depth: number): fc.Arbitrary<NodeSpec[]> {
  const read = fc.constantFrom(...names);
  const text = read.map((name): NodeSpec => ({ kind: 'text', read: name }));
  if (depth === 0) {
    return fc.array(text, { minLength: 1, maxLength: 2 });
  }
  const inner = arbitraryNodes(names, lists, depth - 1);
  const branch = fc
    .record({ read, consequent: inner, otherwise: fc.oneof(fc.constant<NodeSpec[]>([]), inner) })
    .map((node): NodeSpec => ({ kind: 'if', ...node }));
  const alternatives = [text, branch];
  if (lists.length > 0) {
    const loop = fc.constantFrom(...lists).map((list): NodeSpec => ({ kind: 'for', list }));
    alternatives.push(loop);
  }
  return fc.array(fc.oneof(...alternatives), { minLength: 1, maxLength: 3 });
}

/** A small component: props, state, derived values, one effect and markup that reads them. */
export function arbitraryComponent(): fc.Arbitrary<ComponentSpec> {
  return fc
    .record({
      props: fc.subarray([...propNames]),
      stateCount: fc.integer({ min: 1, max: stateNames.length }),
      values: fc.array(fc.integer({ min: 0, max: 9 }), {
        minLength: stateNames.length,
        maxLength: stateNames.length,
      }),
      memoCount: fc.integer({ min: 0, max: memoNames.length }),
      listCount: fc.integer({ min: 0, max: listNames.length }),
      items: fc.uniqueArray(fc.integer({ min: 0, max: 9 }), { maxLength: 4 }),
    })
    .chain((base) => {
      const states = stateNames
        .slice(0, base.stateCount)
        .map((name, index): StateSpec => ({ name, value: base.values[index]! }));
      const lists = listNames
        .slice(0, base.listCount)
        .map((name): ListSpec => ({ name, items: base.items }));
      // Each memo reads names that come before it, so no memo reads itself.
      const memoReads: fc.Arbitrary<MemoSpec>[] = [];
      let before = [...base.props, ...states.map((state) => state.name)];
      for (const name of memoNames.slice(0, base.memoCount)) {
        const visible = before;
        memoReads.push(
          fc
            .subarray(visible, { minLength: 1, maxLength: Math.min(3, visible.length) })
            .map((reads): MemoSpec => ({ name, reads })),
        );
        before = [...before, name];
      }
      return fc.record({
        memos: fc.tuple(...memoReads),
        // The first name is a state, so the effect reads a value that changes.
        effect: fc
          .tuple(fc.constantFrom(...states.map((state) => state.name)), fc.subarray(before))
          .map(([first, rest]) => [first, ...rest.filter((name) => name !== first)].slice(0, 3)),
        body: arbitraryNodes(
          before,
          lists.map((list) => list.name),
          2,
        ),
        props: fc.constant(base.props),
        states: fc.constant(states),
        lists: fc.constant(lists),
      });
    });
}

/** The values that each prop gets in a test. */
export function propValues(spec: ComponentSpec): Record<string, number> {
  const values: Record<string, number> = {};
  for (const [index, name] of spec.props.entries()) {
    values[name] = index + 1;
  }
  return values;
}

function printNodes(nodes: NodeSpec[], indent: string, loop: number): string[] {
  const lines: string[] = [];
  for (const node of nodes) {
    if (node.kind === 'text') {
      lines.push(`${indent}<p>{${node.read}}</p>`);
    } else if (node.kind === 'if') {
      lines.push(`${indent}#if (${node.read} > 3) {`);
      lines.push(...printNodes(node.consequent, `${indent}  `, loop));
      if (node.otherwise.length > 0) {
        lines.push(`${indent}} #else {`);
        lines.push(...printNodes(node.otherwise, `${indent}  `, loop));
      }
      lines.push(`${indent}}`);
    } else {
      const item = `item${loop}`;
      lines.push(`${indent}#for (${item} of ${node.list} by ${item}) {`);
      lines.push(`${indent}  <li>{${item}}</li>`);
      lines.push(`${indent}}`);
    }
  }
  return lines;
}

/** Prints the `.brm` source of a spec. Every declared name is read, so no warning follows. */
export function printComponent(spec: ComponentSpec): string {
  const imports = ['$effect'];
  if (spec.props.length > 0) {
    imports.push('$props');
  }
  if (spec.memos.length > 0) {
    imports.push('$memo');
  }
  if (spec.states.length > 0 || spec.lists.length > 0) {
    imports.push('$signal');
  }
  const script: string[] = [
    `import { ${imports.toSorted().join(', ')} } from 'brumate/signals';`,
    '',
  ];
  if (spec.props.length > 0) {
    const shape = spec.props.map((name) => `${name}: number`).join('; ');
    script.push(`const { ${spec.props.join(', ')} } = $props<{ ${shape} }>();`);
  }
  for (const state of spec.states) {
    script.push(`let ${state.name} = $signal(${state.value});`);
  }
  for (const list of spec.lists) {
    script.push(`let ${list.name} = $signal<number[]>([${list.items.join(', ')}]);`);
  }
  for (const memo of spec.memos) {
    script.push(`const ${memo.name} = $memo(${memo.reads.join(' + ')});`);
  }
  script.push('', '$effect(() => {');
  script.push('  const log = ((globalThis as any).propertyLog ??= []);');
  script.push(`  log.push(${spec.effect.join(' + ')});`);
  script.push('});');

  const markup: string[] = [];
  for (const state of spec.states) {
    markup.push(
      `<button class="inc-${state.name}" onClick=(() => ${state.name}++)>{${state.name}}</button>`,
    );
  }
  for (const list of spec.lists) {
    markup.push(
      `<button class="add-${list.name}" onClick=(() => (${list.name} = [...${list.name}, ${list.name}.length + 20]))>Add</button>`,
    );
  }
  // Declared names that no markup reads still appear once, so the sources stay warning free.
  const declared = readable(spec);
  markup.push(`<p class="all">${declared.map((name) => `{${name}}`).join(' ')}</p>`);
  markup.push(...printNodes(spec.body, '', 0));
  return `<script>\n${script.map((line) => (line ? `  ${line}` : line)).join('\n')}\n</script>\n\n${markup.join('\n')}\n`;
}

/** Sources of small components that compile without warnings. */
export function arbitrarySource(): fc.Arbitrary<string> {
  return arbitraryComponent().map(printComponent);
}
