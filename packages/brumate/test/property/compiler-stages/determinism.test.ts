/**
 * CMP-01 and CMP-02: `compile` is deterministic, and the order of declarations that do not
 * depend on each other does not change what the output is made of.
 */
import * as fc from 'fast-check';
import { describe, it } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { longTest } from './support.ts';
import { expect } from 'vitest';
import { arbitrarySpec, printSpec } from './sources.ts';
import type { SourceSpec } from './sources.ts';
import { compileGenerated, modulesOf } from './support.ts';
import type { CompileResult } from '../../../src/compile.ts';
import type { GraphNode } from '../../../src/graph.ts';

/** The same count of every helper over all modules, in a sorted list, so that order is gone. */
function helperCounts(result: CompileResult): string[] {
  const counts = new Map<string, number>();
  for (const code of Object.values(modulesOf(result))) {
    for (const match of code.matchAll(/\$\$b\.([A-Za-z_$][\w$]*)/g)) {
      counts.set(match[1]!, (counts.get(match[1]!) ?? 0) + 1);
    }
  }
  return [...counts].toSorted().map(([name, count]) => `${name}:${count}`);
}

/** A name for a graph node that does not depend on offsets or on declaration order. */
function labelOf(result: CompileResult, node: GraphNode): string {
  if (node.kind === 'source') {
    return `source:${node.declaration.name}`;
  }
  const { range } = node.site;
  const text = result.file.source.slice(range.start, range.end).replaceAll(/\s+/g, ' ');
  return node.kind === 'memo' ? `memo:${node.declaration.name}` : `${node.kind}:${text}`;
}

/**
 * What the output is made of, without the order of declarations: the helper counts, the part
 * count, the warnings, and the graph by name (edges, live nodes, unread memos), and for each scope
 * ID the names of its slots, its number of anchors and whether it needs an ID.
 */
function summary(result: CompileResult): unknown {
  const { graph } = result.plan;
  const scopes: string[] = [];
  for (const plan of result.plan.scopes.values()) {
    const slots = plan.slots.map((slot) => slot.name).toSorted();
    scopes.push(
      `${plan.scope.id}:${plan.scope.kind}:${slots.join(',')}:${plan.anchors}:${plan.needsId}`,
    );
  }
  return {
    helpers: helperCounts(result),
    parts: Object.keys(result.parts).length,
    clientCode: result.clientCode,
    warnings: result.warnings.map((warning) => warning.message).toSorted(),
    edges: graph.edges
      .map((edge) => `${labelOf(result, edge.from)} -> ${labelOf(result, edge.to)}`)
      .toSorted(),
    nodes: graph.nodes.map((node) => labelOf(result, node)).toSorted(),
    live: [...graph.live].map((node) => labelOf(result, node)).toSorted(),
    unread: [...graph.unread].map((declaration) => declaration.name).toSorted(),
    scopes: scopes.toSorted(),
    css: result.css,
  };
}

/** A spec and a permutation of its signals and of its functions. */
function arbitraryOrder(): fc.Arbitrary<{ spec: SourceSpec; nums: number[]; functions: number[] }> {
  return arbitrarySpec().chain((spec) =>
    fc.record({
      spec: fc.constant(spec),
      nums: fc.shuffledSubarray(
        spec.nums.map((_, index) => index),
        {
          minLength: spec.nums.length,
          maxLength: spec.nums.length,
        },
      ),
      functions: fc.shuffledSubarray(
        spec.functions.map((_, index) => index),
        {
          minLength: spec.functions.length,
          maxLength: spec.functions.length,
        },
      ),
    }),
  );
}

describe('compile is deterministic', { timeout: longTest }, () => {
  // CMP-01: two compiles of one source give byte-equal modules, tables, CSS and warnings.
  it('gives byte-equal output when it compiles the same source twice', async () => {
    await assertProperty(arbitrarySpec(), (spec) => {
      const source = printSpec(spec);
      const first = compileGenerated(source);
      const second = compileGenerated(source);
      expect(modulesOf(second)).toEqual(modulesOf(first));
      expect(second.table).toBe(first.table);
      expect(second.css).toBe(first.css);
      expect(second.clientCode).toBe(first.clientCode);
      expect(second.warnings).toEqual(first.warnings);
    });
  });

  // CMP-01: the source map and the component ID do not depend on a compile that came before.
  it('gives the same component ID and maps when other files compile in between', async () => {
    await assertProperty(fc.tuple(arbitrarySpec(), arbitrarySpec()), ([one, other]) => {
      const source = printSpec(one);
      const first = compileGenerated(source);
      compileGenerated(printSpec(other), 'Other.brm');
      const second = compileGenerated(source);
      expect(second.plan.id).toBe(first.plan.id);
      expect(second.maps).toEqual(first.maps);
    });
  });
});

describe('the order of independent declarations', { timeout: longTest }, () => {
  // CMP-02: swapping signal declarations and function declarations keeps the graph by name (nodes,
  // edges, live, unread), the slot names, anchor counts and IDs of each scope, the helper counts,
  // the part count and the warnings.
  it('does not change the graph, the scopes, the helpers, the parts or the warnings', async () => {
    await assertProperty(arbitraryOrder(), ({ spec, nums, functions }) => {
      const plain = compileGenerated(printSpec(spec));
      const shuffled = compileGenerated(
        printSpec(spec, { numOrder: nums, functionOrder: functions }),
      );
      expect(summary(shuffled)).toEqual(summary(plain));
    });
  });
});
