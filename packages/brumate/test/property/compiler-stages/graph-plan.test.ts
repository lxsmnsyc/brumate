/**
 * CMP-05, CMP-06, CMP-07, CMP-09 and CMP-17: the graph is acyclic and closed under reads, the
 * client roots cover the live nodes, the plan gives each scope one ID and each anchor one slot,
 * and the edits of one `Patch` do not overlap.
 */
import { describe, expect, it, vi } from 'vitest';
import { assertProperty } from '../support/run.ts';
import { longTest } from './support.ts';
import { Patch } from '../../../src/codegen/patch.ts';
import type { Graph, GraphNode } from '../../../src/graph.ts';
import type { Declaration } from '../../../src/model.ts';
import { arbitrarySource, arbitrarySpec, printSpec } from './sources.ts';
import type { SourceSpec } from './sources.ts';
import { compileGenerated } from './support.ts';

/** The nodes that each node points at. */
function successors(graph: Graph): Map<GraphNode, GraphNode[]> {
  const map = new Map<GraphNode, GraphNode[]>();
  for (const node of graph.nodes) {
    map.set(node, []);
  }
  for (const edge of graph.edges) {
    map.get(edge.from)!.push(edge.to);
  }
  return map;
}

/** The node of a source or memo declaration. */
function nodeOf(graph: Graph, declaration: Declaration): GraphNode | undefined {
  for (const node of graph.nodes) {
    if ((node.kind === 'source' || node.kind === 'memo') && node.declaration === declaration) {
      return node;
    }
  }
  return undefined;
}

/** True when the memo is a node of an unread declaration. */
function isUnread(graph: Graph, node: GraphNode): boolean {
  return node.kind === 'memo' && graph.unread.has(node.declaration);
}

describe('the graph', { timeout: longTest }, () => {
  // CMP-06: no node reaches itself through the edges.
  it('has no cycle', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const { graph } = compileGenerated(source).plan;
      const next = successors(graph);
      // 0 is unseen, 1 is on the path, 2 is done.
      const state = new Map<GraphNode, number>();
      for (const start of graph.nodes) {
        if (state.get(start) === 2) {
          continue;
        }
        const path: Array<{ node: GraphNode; index: number }> = [{ node: start, index: 0 }];
        state.set(start, 1);
        while (path.length > 0) {
          const top = path.at(-1)!;
          const targets = next.get(top.node)!;
          if (top.index === targets.length) {
            state.set(top.node, 2);
            path.pop();
            continue;
          }
          const target = targets[top.index++]!;
          expect(state.get(target) ?? 0, 'an edge returns to a node on the path').not.toBe(1);
          if (state.get(target) !== 2) {
            state.set(target, 1);
            path.push({ node: target, index: 0 });
          }
        }
      }
    });
  });

  // CMP-05, self-consistency guard (it restates `graph.ts`): each tracked read of a signal, prop or
  // memo by a node is an edge into that node.
  it('has an edge for each tracked read outside a function (self-consistency)', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const { graph } = compileGenerated(source).plan;
      for (const declaration of graph.model.declarations) {
        const from = nodeOf(graph, declaration);
        if (from === undefined) {
          continue;
        }
        for (const read of declaration.reads) {
          if (!read.tracked || read.inFunction) {
            continue;
          }
          const to = graph.nodes.find((node) => 'site' in node && node.site === read.site);
          if (to === undefined || to === from) {
            continue;
          }
          const found = graph.edges.some((edge) => edge.from === from && edge.to === to);
          expect(found, `${declaration.name} read at ${read.range.start}`).toBe(true);
        }
      }
    });
  });

  // CMP-05, self-consistency guard: a value that changes marks everything it reaches as live,
  // except unread memos.
  it('marks every node that a live node reaches as live (self-consistency)', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const { graph } = compileGenerated(source).plan;
      const notLive = graph.edges.filter(
        (edge) => graph.live.has(edge.from) && !graph.live.has(edge.to),
      );
      for (const edge of notLive) {
        expect(isUnread(graph, edge.to), 'a reader of a live node is not live').toBe(true);
      }
    });
  });

  // CMP-05, self-consistency guard: a signal that browser code writes is live.
  it('makes a signal live when code that runs in the browser writes it (self-consistency)', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const { graph } = compileGenerated(source).plan;
      for (const declaration of graph.model.declarations) {
        if (declaration.kind !== 'signal') {
          continue;
        }
        const node = nodeOf(graph, declaration);
        const written = declaration.writes.some((write) => graph.reached.has(write.site));
        const live = node !== undefined && graph.live.has(node);
        expect(!written || live, `${declaration.name} is live`).toBe(true);
      }
    });
  });

  // CMP-06, self-consistency guard: each live binding, block and effect has its code in the browser.
  it('has client code for every live node that holds a site (self-consistency)', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const { plan } = compileGenerated(source);
      for (const node of plan.graph.live) {
        if (node.kind === 'source') {
          continue;
        }
        expect(
          plan.clientSites.has(node.site),
          `${node.kind} node at ${node.site.range.start}`,
        ).toBe(true);
      }
    });
  });

  // CMP-07, self-consistency guard: an unread memo is never live, and a memo that live code reads
  // is not unread.
  it('keeps an unread memo out of the live set and a read memo out of the unread set (self-consistency)', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const { plan } = compileGenerated(source);
      const { graph } = plan;
      for (const declaration of graph.unread) {
        const node = nodeOf(graph, declaration);
        expect(node !== undefined && graph.live.has(node), `${declaration.name} is live`).toBe(
          false,
        );
        for (const read of declaration.reads) {
          const reader = read.site.declaration;
          expect(
            reader !== undefined && graph.unread.has(reader),
            `${declaration.name} is read by code that runs in the browser`,
          ).toBe(true);
        }
      }
    });
  });
});

/**
 * The signals and props that each readable name follows, from the spec that printed it. A plain
 * `const m = a + b` is computed once and follows nothing (reactive-graph.md): only `$memo` does.
 */
function dependenciesOf(spec: SourceSpec): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const name of [...spec.props, ...spec.nums, ...(spec.hasText ? ['s'] : [])]) {
    map.set(name, new Set([name]));
  }
  for (const memo of spec.memos) {
    const deps = new Set<string>();
    for (const read of memo.kind === 'memo' ? memo.reads : []) {
      for (const dep of map.get(read)!) {
        deps.add(dep);
      }
    }
    map.set(memo.name, deps);
  }
  return map;
}

/** The binding nodes whose site covers an offset of the expanded source. */
function readersAt(graph: Graph, offset: number): GraphNode[] {
  return graph.nodes.filter(
    (node) =>
      node.kind === 'binding' && node.site.range.start <= offset && offset < node.site.range.end,
  );
}

/** The nodes that a node reaches through edges, itself included. */
function reachableFrom(graph: Graph, start: GraphNode): Set<GraphNode> {
  const next = successors(graph);
  const seen = new Set<GraphNode>([start]);
  for (const node of seen) {
    for (const target of next.get(node)!) {
      seen.add(target);
    }
  }
  return seen;
}

describe('the graph against the generator', { timeout: longTest }, () => {
  // CMP-05, oracle from the spec: every `{name}` that the generator printed in markup has a binding
  // node whose site covers it.
  it('has a binding node for each read that the generator printed', async () => {
    await assertProperty(arbitrarySpec(), (spec) => {
      const result = compileGenerated(printSpec(spec));
      const names = [...dependenciesOf(spec).keys()];
      const source = result.file.source;
      const markup = source.slice(source.lastIndexOf('</script>'));
      const base = source.length - markup.length;
      let found = 0;
      for (const match of markup.matchAll(new RegExp(`\\{(${names.join('|')})\\}`, 'g'))) {
        found++;
        const offset = base + match.index + 1;
        expect(
          readersAt(result.plan.graph, offset).length,
          `{${match[1]}} at ${offset}`,
        ).toBeGreaterThan(0);
      }
      // Each name is read in the summary paragraph, so the property is never empty.
      expect(found).toBeGreaterThanOrEqual(names.length);
    });
  });

  // CMP-05, oracle from the spec: every signal has a button that writes it, so each reader that the
  // generator printed of a name that depends on it is reachable from its node.
  it('reaches each printed reader from the signals that it depends on', async () => {
    await assertProperty(arbitrarySpec(), (spec) => {
      const result = compileGenerated(printSpec(spec));
      const { graph } = result.plan;
      const dependencies = dependenciesOf(spec);
      const source = result.file.source;
      const markup = source.slice(source.lastIndexOf('</script>'));
      const base = source.length - markup.length;
      for (const signal of spec.nums) {
        const declaration = graph.model.declarations.find(
          (item) => item.name === signal && item.kind === 'signal',
        );
        const from = declaration && nodeOf(graph, declaration);
        expect(from, `node of ${signal}`).toBeDefined();
        const reached = reachableFrom(graph, from!);
        for (const [name, deps] of dependencies) {
          if (!deps.has(signal)) {
            continue;
          }
          for (const match of markup.matchAll(new RegExp(`\\{${name}\\}`, 'g'))) {
            const readers = readersAt(graph, base + match.index + 1);
            const hit = readers.some((reader) => reached.has(reader));
            expect(hit, `a write of ${signal} reaches {${name}} at ${base + match.index}`).toBe(
              true,
            );
          }
        }
      }
    });
  });
});

describe('the plan', { timeout: longTest }, () => {
  // CMP-09, self-consistency guard: no two scopes share an ID, and each scope with a plan is a
  // scope of the model.
  it('gives each scope one ID (self-consistency)', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const { plan } = compileGenerated(source);
      const ids = plan.graph.model.scopes.map((scope) => scope.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const scope of plan.scopes.keys()) {
        expect(plan.graph.model.scopes).toContain(scope);
      }
    });
  });

  // CMP-09, self-consistency guard: the anchors of a scope have the indexes 0 to n-1, each once (a sole content shares its
  // element's), and the scope needs an ID.
  it('gives each anchor of a scope one slot (self-consistency)', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const { plan } = compileGenerated(source);
      for (const scopePlan of plan.scopes.values()) {
        const indexes: number[] = [];
        for (const [target, scope] of plan.anchorScopes) {
          // An insert that is the only content of an element shares the anchor of the element.
          if (scope === scopePlan.scope && !plan.contents.has(target as never)) {
            indexes.push(plan.anchors.get(target)!);
          }
        }
        expect(indexes.toSorted((a, b) => a - b)).toEqual(
          Array.from({ length: scopePlan.anchors }, (_, index) => index),
        );
        const needs = scopePlan.anchors > 0 || scopePlan.scope.kind === 'component';
        expect(scopePlan.needsId || !needs, `scope ${scopePlan.scope.id} needs an ID`).toBe(true);
      }
      // A sole content has the anchor of an element of the same scope.
      for (const content of plan.contents) {
        expect(plan.anchorScopes.get(content)).toBeDefined();
      }
      // Every anchor belongs to a scope of the plan.
      for (const target of plan.anchors.keys()) {
        expect(plan.scopes.has(plan.anchorScopes.get(target)!)).toBe(true);
      }
    });
  });

  // CMP-09, self-consistency guard: the slots of a scope are distinct declarations of that scope.
  it('lists each slot of a scope once, from that scope (self-consistency)', async () => {
    await assertProperty(arbitrarySource(), (source) => {
      const { plan } = compileGenerated(source);
      for (const scopePlan of plan.scopes.values()) {
        expect(new Set(scopePlan.slots).size).toBe(scopePlan.slots.length);
        for (const slot of scopePlan.slots) {
          expect(slot.scope).toBe(scopePlan.scope);
        }
      }
    });
  });
});

/** True when two edits touch the same characters. Two inserts at one place do not. */
function overlaps(a: [number, number], b: [number, number]): boolean {
  if (a[0] === a[1] && b[0] === b[1]) {
    return false;
  }
  if (a[0] === a[1]) {
    return b[0] < a[0] && a[0] < b[1];
  }
  if (b[0] === b[1]) {
    return a[0] < b[0] && b[0] < a[1];
  }
  return a[0] < b[1] && b[0] < a[1];
}

describe('patches', { timeout: longTest }, () => {
  // CMP-17: while a file compiles, the edits of one `Patch` never overlap.
  it('hold edits that do not overlap', async () => {
    const replace = Patch.prototype.replace;
    const insert = Patch.prototype.insert;
    let total = 0;
    await assertProperty(arbitrarySource(), (source) => {
      const edits = new Map<Patch, Array<[number, number]>>();
      function record(patch: Patch, start: number, end: number): void {
        const list = edits.get(patch) ?? [];
        list.push([start, end]);
        total++;
        edits.set(patch, list);
      }
      const replaceSpy = vi.spyOn(Patch.prototype, 'replace').mockImplementation(function (
        this: Patch,
        start: number,
        end: number,
        text: string,
      ) {
        record(this, start, end);
        replace.call(this, start, end, text);
      });
      const insertSpy = vi.spyOn(Patch.prototype, 'insert').mockImplementation(function (
        this: Patch,
        offset: number,
        text: string,
      ) {
        record(this, offset, offset);
        insert.call(this, offset, text);
      });
      try {
        compileGenerated(source);
      } finally {
        replaceSpy.mockRestore();
        insertSpy.mockRestore();
      }
      for (const list of edits.values()) {
        for (const [index, edit] of list.entries()) {
          for (const other of list.slice(index + 1)) {
            expect(overlaps(edit, other), `edits ${edit} and ${other}`).toBe(false);
          }
        }
      }
    });
    // The spies saw edits, so the property was not empty.
    expect(total).toBeGreaterThan(0);
  });
});
