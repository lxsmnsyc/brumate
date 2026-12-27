/**
 * CMP-19 and CMP-23: the module script of a component is in the shared part only, and a compound
 * write to a signal is rewritten to a write of its slot, also from inside nested blocks.
 */
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { arbitrarySpec, printSpec } from './sources.ts';
import { compileGenerated, compoundWrites, longTest, modulesOf } from './support.ts';

const operators = ['+=', '-=', '*=', '||=', '&&=', '??=', '**=', '%='];
const unary = ['++', '--'];

/** A statement that writes the signal `name` with an operator that reads it. */
function arbitraryWrite(): fc.Arbitrary<string> {
  const name = fc.constantFrom('a', 'b', 'c');
  return fc.oneof(
    fc
      .tuple(name, fc.constantFrom(...operators), fc.integer({ min: 1, max: 9 }))
      .map(([target, operator, value]) => `${target} ${operator} ${value};`),
    fc.tuple(name, fc.constantFrom(...unary)).map(([target, operator]) => `${target}${operator};`),
    fc.tuple(name, fc.constantFrom(...unary)).map(([target, operator]) => `${operator}${target};`),
  );
}

/** A component with one handler that runs the writes, inside `depth` nested blocks. */
function arbitraryHandler(): fc.Arbitrary<{ source: string; names: string[] }> {
  return fc
    .record({
      writes: fc.array(arbitraryWrite(), { minLength: 1, maxLength: 4 }),
      depth: fc.integer({ min: 0, max: 2 }),
      loop: fc.boolean(),
    })
    .map(({ writes, depth, loop }) => {
      const inner = `<button onClick=(() => { ${writes.join(' ')} })>{a}{b}{c}</button>`;
      let markup = inner;
      for (let level = 0; level < depth; level++) {
        markup = `#if (a > ${level}) {\n${markup}\n}`;
      }
      if (loop) {
        markup = `#for (item of items by item) {\n${markup}<i>{item}</i>\n}`;
      }
      const source = `<script>
  import { $signal } from 'brumate/signals';
  let a = $signal(1);
  let b = $signal(2);
  let c = $signal(3);
  let items = $signal<number[]>([1, 2]);
</script>

${markup}
<p>{a}{b}{c}</p>
`;
      return { source, names: ['a', 'b', 'c'] };
    });
}

describe('rewrites', { timeout: longTest }, () => {
  // CMP-23: no client module keeps `a += 1`, `a++` or `--a` on a signal name.
  it('rewrite a compound write of a signal to a write of its slot', async () => {
    await assertProperty(arbitraryHandler(), ({ source, names }) => {
      const result = compileGenerated(source);
      expect(result.warnings).toEqual([]);
      for (const [name, code] of Object.entries(modulesOf(result))) {
        if (name === 'server') {
          continue;
        }
        const written = compoundWrites(code);
        for (const signal of names) {
          expect(written.has(signal), `${name} writes ${signal} by name`).toBe(false);
        }
      }
      // The handlers write through the runtime.
      expect(Object.values(result.parts).join('')).toMatch(/\$\$b\.(set|update)\(/);
    });
  });
});

describe('the module script', { timeout: longTest }, () => {
  // CMP-19: the code of the module script is in the shared part, once, and nowhere else.
  it('is in the shared part of the client entry only', async () => {
    await assertProperty(arbitrarySpec(), (spec) => {
      const result = compileGenerated(printSpec({ ...spec, moduleScript: true }));
      const holders = Object.entries(modulesOf(result)).filter(([, code]) =>
        code.includes('return n * 2'),
      );
      expect(holders.map(([name]) => name).toSorted()).toEqual(['part:shared', 'server']);
      expect(result.parts.shared!.match(/return n \* 2/g)).toHaveLength(1);
    });
  });
});
