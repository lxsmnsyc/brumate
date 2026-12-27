import * as fc from 'fast-check';

/** Markup before a `#defer` block: loops and branches that make blocks of their own. */
export type Filler =
  | { kind: 'text' }
  | { kind: 'for'; extra: number }
  | { kind: 'if'; whenTrue: Filler[]; whenFalse: Filler[] };

export interface DeferSpec {
  before: Filler[];
  after: Filler[];
}

/** The props of a render of a deferred page. */
export interface DeferProps {
  flag: boolean;
  n: number;
}

function arbitraryFillers(depth: number): fc.Arbitrary<Filler[]> {
  const text = fc.constant<Filler>({ kind: 'text' });
  const loop = fc.nat(2).map((extra): Filler => ({ kind: 'for', extra }));
  if (depth === 0) {
    return fc.array(fc.oneof(text, loop), { maxLength: 2 });
  }
  const inner = arbitraryFillers(depth - 1);
  const branch = fc
    .record({ whenTrue: inner, whenFalse: inner })
    .map((node): Filler => ({ kind: 'if', ...node }));
  return fc.array(fc.oneof(text, loop, branch), { maxLength: 3 });
}

/** Pages with loops and branches around one `#defer` block. */
export function arbitraryDeferPage(): fc.Arbitrary<DeferSpec> {
  return fc.record({ before: arbitraryFillers(2), after: arbitraryFillers(1) });
}

/** The props of two renders, which differ in the branches and the lengths of the loops. */
export function arbitraryProps(): fc.Arbitrary<[DeferProps, DeferProps]> {
  const props = fc.record({ flag: fc.boolean(), n: fc.nat(3) });
  return fc.tuple(props, props);
}

function printFillers(fillers: Filler[], indent: string, loops: number[]): string {
  let out = '';
  for (const filler of fillers) {
    if (filler.kind === 'text') {
      out += `${indent}<b>{n}</b>\n`;
    } else if (filler.kind === 'for') {
      loops.push(filler.extra);
      out += `${indent}#for (item of list${loops.length - 1}) {\n${indent}  <i>{item}</i>\n${indent}}\n`;
    } else {
      out += `${indent}#if (flag) {\n${printFillers(filler.whenTrue, `${indent}  `, loops)}${indent}  <u>yes</u>\n`;
      out += `${indent}} #else {\n${printFillers(filler.whenFalse, `${indent}  `, loops)}${indent}  <s>no</s>\n${indent}}\n`;
    }
  }
  return out;
}

/** The `.brm` source of a page with a `#defer` block in the middle. */
export function printDeferPage(spec: DeferSpec): string {
  const loops: number[] = [];
  const before = printFillers(spec.before, '', loops);
  const after = printFillers(spec.after, '', loops);
  let source = `<script>
  import { $props, $signal } from 'brumate/signals';

  const { flag, n } = $props<{ flag: boolean; n: number }>();
  let count = $signal(0);
`;
  for (const [index, extra] of loops.entries()) {
    source += `  const list${index} = Array.from({ length: n + ${extra} }, (_, at) => at);\n`;
  }
  source += `</script>\n\n<p>top</p>\n${before}`;
  source += `#defer ('idle') {\n  <p class="deferred">{count}</p>\n  <button onClick=(() => count++)>{count}</button>\n`;
  source += `} #else {\n  <i>waiting</i>\n}\n${after}<p>end {n} {flag}</p>\n`;
  return source;
}
