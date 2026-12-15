import { describe, expect, it } from 'vitest';
import { compileSource } from '../support/page.ts';
import { enumerateGraphs, nodeName, printGraph } from './model.ts';
import type { Graph } from './model.ts';

/** The names of the updates that each slot lists in the table `g` of the client module. */
function readTable(client: string): Map<number, string[]> {
  const line = client.split('\n').find((entry) => entry.startsWith('export const g = '))!;
  const table = new Map<number, string[]>();
  for (const match of line.matchAll(/(\d+): \[((?:\[\d+, "\w+"\](?:, )?)*)\]/g)) {
    const names = [...match[2]!.matchAll(/"(\w+)"/g)].map((name) => name[1]!);
    table.set(Number(match[1]), names);
  }
  return table;
}

interface Updates {
  /** Memo update name to the slot it computes. */
  memos: Map<string, number>;
  /** Effect update name to the number in the source (`e0`, `e1`). */
  effects: Map<string, number>;
}

/** Reads which update computes which memo and which runs which effect, from the update code. */
function readUpdates(code: string): Updates {
  const memos = new Map<string, number>();
  const effects = new Map<string, number>();
  for (const match of code.matchAll(
    /export function (m\d+)\(\$\$s\) \{\s+\$\$b\.memo\(\$\$s, (\d+),/g,
  )) {
    memos.set(match[1]!, Number(match[2]));
  }
  for (const match of code.matchAll(
    /export function (e\d+)\(\$\$s\) \{\s+\$\$b\.effect\(\$\$s, "e\d+", \(\) => \{\s+track\$\(\$\$s, 'e(\d+)'/g,
  )) {
    effects.set(match[1]!, Number(match[2]));
  }
  return { memos, effects };
}

/** The rank of an update: the number in its name. */
function rank(name: string): number {
  return Number(name.slice(1));
}

/** Checks what the compiler wrote for one graph. Throws a message with the graph. */
function checkGraph(graph: Graph): void {
  const compiled = compileSource(
    printGraph(
      graph,
      Array.from({ length: graph.states }, () => 0),
    ),
  );
  const table = readTable(compiled.client);
  const updates = readUpdates(Object.values(compiled.parts).join('\n'));
  const where = JSON.stringify(graph);

  // The update of each memo is the one that computes its slot, and each memo has one.
  const memoName = new Map<number, string>();
  for (const [name, slot] of updates.memos) {
    memoName.set(slot, name);
  }
  expect(memoName.size, `memos of ${where}`).toBe(graph.memos.length);
  const effectName = new Map<number, string>();
  for (const [name, index] of updates.effects) {
    effectName.set(index, name);
  }
  expect(effectName.size, `effects of ${where}`).toBe(graph.effects.length);

  // Each slot lists exactly its direct readers: the memos and effects that read it.
  for (let node = 0; node < graph.states + graph.memos.length; node++) {
    const expected: string[] = [];
    for (const [index, reads] of graph.memos.entries()) {
      if (reads.includes(node)) {
        expected.push(memoName.get(graph.states + index)!);
      }
    }
    for (const [index, reads] of graph.effects.entries()) {
      if (reads.includes(node)) {
        expected.push(effectName.get(index)!);
      }
    }
    const listed = (table.get(node) ?? []).filter((name) => name[0] !== 'u');
    expect(listed.toSorted(), `readers of ${nodeName(graph, node)} in ${where}`).toEqual(
      expected.toSorted(),
    );
  }

  // The rank of a memo is above the rank of every memo it reads, so a pass runs it after them.
  const lower: string[] = [];
  for (const [index, reads] of graph.memos.entries()) {
    const name = memoName.get(graph.states + index)!;
    for (const read of reads) {
      if (read >= graph.states && rank(name) <= rank(memoName.get(read)!)) {
        lower.push(`m${index} (${name}) reads ${memoName.get(read)}`);
      }
    }
  }
  expect(lower, `memos not ranked above what they read in ${where}`).toEqual([]);
}

describe('what the compiler writes for a graph', () => {
  it('lists the direct readers of each slot and ranks memos after the memos they read', () => {
    let count = 0;
    for (const graph of enumerateGraphs(5)) {
      checkGraph(graph);
      count++;
    }
    expect(count).toBe(2035);
  }, 120_000);
});
