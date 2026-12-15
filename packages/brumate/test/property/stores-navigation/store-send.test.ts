/* oxlint-disable vitest/no-conditional-expect -- A model test checks the page after the command that ran, so the checks follow the kind of command. */
/**
 * Store sends (STO-01).
 *
 * Invariant: a send to a store reaches each reader once, in one pass, and a derived store
 * computes at most once per send, after the stores it reads, from values of the new state.
 *
 * Model: a DAG of `Store`s (sources) and `derived` stores. A derived store has the function
 * `f(values) = (id + sum of values * (k + 1)) mod 5`, so equal values happen and a send of an
 * equal value is a no-op. The model keeps only the values of the sources and recomputes every
 * node from them. A derived store runs (is started) while it has a listener, or a started
 * derived store reads it.
 *
 * Commands: `send(source, value)`, `sub(node)`, `unsub(subscription)`, `read(node)`.
 *
 * Expected after a command `send`:
 * - nothing happens when the value is equal;
 * - each listener of a node whose model value changed hears the new value once, and no other;
 * - a started derived store runs its function once if a store it reads changed, else never,
 *   with the values of the new state (no glitch);
 * - the top-level pass of the page runs once, and every listener call is inside a pass.
 */
import { afterEach, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { derived, store } from '../../../src/runtime/store.ts';
import type { Store, StoreLike } from '../../../src/runtime/store.ts';
import { assertProperty } from '../support/run.ts';

const PASS = Symbol.for('brumate.pass');

interface NodeSpec {
  /** The ids of the nodes it reads. Empty for a source. */
  reads: number[];
}

interface Graph {
  sources: number;
  nodes: NodeSpec[];
}

type Command =
  | { t: 'send'; node: number; value: number }
  | { t: 'sub'; node: number }
  | { t: 'unsub'; at: number }
  | { t: 'read'; node: number };

const graph = fc
  .record({
    sources: fc.integer({ min: 1, max: 3 }),
    derived: fc.integer({ min: 1, max: 5 }),
  })
  .chain(({ sources, derived: count }) => {
    const reads: fc.Arbitrary<number[]>[] = [];
    for (let index = 0; index < count; index++) {
      const below = sources + index;
      reads.push(
        fc.uniqueArray(fc.integer({ min: 0, max: below - 1 }), { minLength: 1, maxLength: 3 }),
      );
    }
    return fc.tuple(...reads).map((lists): Graph => ({
      sources,
      nodes: [
        ...Array.from({ length: sources }, () => ({ reads: [] })),
        ...lists.map((list) => ({ reads: list })),
      ],
    }));
  });

function commands(size: number): fc.Arbitrary<Command[]> {
  const node = fc.integer({ min: 0, max: size - 1 });
  return fc.array(
    fc.oneof(
      fc.record({ t: fc.constant('send' as const), node, value: fc.integer({ min: 0, max: 4 }) }),
      fc.record({ t: fc.constant('sub' as const), node }),
      fc.record({ t: fc.constant('unsub' as const), at: fc.nat(20) }),
      fc.record({ t: fc.constant('read' as const), node }),
    ),
    { minLength: 1, maxLength: 25 },
  );
}

/** The function of derived node `id`, which the model and the runtime share. */
function combine(id: number, values: number[]): number {
  let total = id;
  for (const [index, value] of values.entries()) {
    total += value * (index + 1);
  }
  return total % 5;
}

/** The values of every node for the values of the sources. */
function evaluate(spec: Graph, sources: number[]): number[] {
  const values: number[] = [...sources];
  for (let id = spec.sources; id < spec.nodes.length; id++) {
    values.push(
      combine(
        id,
        spec.nodes[id]!.reads.map((read) => values[read]!),
      ),
    );
  }
  return values;
}

/** The nodes that run: those with a listener and everything they read, through derived stores. */
function started(spec: Graph, listened: Set<number>): Set<number> {
  const out = new Set<number>();
  const visit = (id: number): void => {
    if (out.has(id)) {
      return;
    }
    out.add(id);
    for (const read of spec.nodes[id]!.reads) {
      visit(read);
    }
  };
  for (const id of listened) {
    visit(id);
  }
  return out;
}

let restore: (() => void) | undefined;

afterEach(() => {
  restore?.();
  restore = undefined;
});

describe('store sends', () => {
  it('reach each reader once in one pass, and compute a derived store once from the new state', async () => {
    await assertProperty(
      graph.chain((spec) =>
        fc.record({ spec: fc.constant(spec), list: commands(spec.nodes.length) }),
      ),
      ({ spec, list }) => {
        // Count the passes of the page, as the core installs them.
        let depth = 0;
        let tops = 0;
        const slot = globalThis as unknown as Record<symbol, unknown>;
        const before = slot[PASS];
        slot[PASS] = <R>(run: () => R): R => {
          if (depth++ === 0) {
            tops++;
          }
          try {
            return run();
          } finally {
            depth--;
          }
        };
        restore = () => {
          slot[PASS] = before;
        };

        // The runtime graph, with a log of the runs of each derived function.
        let runs: Array<[id: number, inputs: number[]]> = [];
        const sources = spec.nodes.slice(0, spec.sources).map(() => store(0));
        const stores: StoreLike<number>[] = [...sources];
        for (let id = spec.sources; id < spec.nodes.length; id++) {
          const inputs = spec.nodes[id]!.reads.map((read) => stores[read]!);
          stores.push(
            derived(inputs, (values: number[]) => {
              runs.push([id, [...values]]);
              return combine(id, values);
            }),
          );
        }

        const state = sources.map(() => 0);
        const subs: Array<{ node: number; off: () => void }> = [];
        let heard: Array<[node: number, value: number]> = [];
        let outside = 0;

        for (const command of list) {
          if (command.t === 'sub') {
            const node = command.node;
            const off = stores[node]!.subscribe((value) => {
              if (depth === 0) {
                outside++;
              }
              heard.push([node, value]);
            });
            subs.push({ node, off });
            // The start of a derived store runs it, which is not a send.
            runs = [];
          } else if (command.t === 'unsub') {
            if (subs.length > 0) {
              const [gone] = subs.splice(command.at % subs.length, 1);
              gone!.off();
            }
          } else if (command.t === 'read') {
            expect(stores[command.node]!.get()).toBe(evaluate(spec, state)[command.node]);
            runs = [];
          } else {
            const index = command.node % spec.sources;
            const was = evaluate(spec, state);
            const listened = new Set(subs.map((sub) => sub.node));
            const running = started(spec, listened);
            heard = [];
            runs = [];
            tops = 0;
            sources[index]!.set(command.value);
            state[index] = command.value;
            const now = evaluate(spec, state);

            // Listeners: one call for each listener of a node that changed.
            const expected: Array<[number, number]> = [];
            for (const sub of subs) {
              if (now[sub.node] !== was[sub.node]) {
                expected.push([sub.node, now[sub.node]!]);
              }
            }
            expect(heard.toSorted(order)).toEqual(expected.toSorted(order));

            // Derived functions: once when a store they read changed, never otherwise.
            const expectedRuns: number[] = [];
            for (let id = spec.sources; id < spec.nodes.length; id++) {
              const changed = spec.nodes[id]!.reads.some((read) => now[read] !== was[read]);
              if (running.has(id) && changed) {
                expectedRuns.push(id);
              }
            }
            expect(runs.map(([id]) => id).toSorted((a, b) => a - b)).toEqual(expectedRuns);
            // Each run saw the values of the new state, never a mix.
            for (const [id, inputs] of runs) {
              expect(inputs).toEqual(spec.nodes[id]!.reads.map((read) => now[read]));
            }

            // One pass for a send that changed the source, none for an equal one.
            expect(tops).toBe(now[index] === was[index] ? 0 : 1);
            expect(outside).toBe(0);
          }
        }
        for (const sub of subs) {
          sub.off();
        }
        restore();
        restore = undefined;
      },
    );
  });
});

/** Orders pairs of node and value. */
function order(a: [number, number], b: [number, number]): number {
  return a[0] - b[0] || a[1] - b[1];
}

describe('listeners of a send', () => {
  it('run before a derived store computes, and one added during the send runs in it', async () => {
    await assertProperty(
      fc.record({
        before: fc.integer({ min: 0, max: 3 }),
        after: fc.integer({ min: 0, max: 3 }),
        adder: fc.nat(6),
        value: fc.integer({ min: 1, max: 9 }),
      }),
      ({ before, after, adder, value }) => {
        const source: Store<number> = store(0);
        const log: string[] = [];
        const offs: Array<() => void> = [];
        let added = 0;
        const plain = (name: string, adds = false): void => {
          offs.push(
            source.subscribe(() => {
              log.push(name);
              if (adds && added === 0) {
                added++;
                offs.push(source.subscribe((heard) => log.push(`late:${heard}`)));
              }
            }),
          );
        };
        // Plain listeners before and after the one of the derived store.
        const total = before + after;
        const names: string[] = [];
        for (let index = 0; index < total; index++) {
          names.push(`L${index}`);
        }
        for (let index = 0; index < before; index++) {
          plain(names[index]!, index === adder % Math.max(total, 1));
        }
        const double = derived(source, (x: number) => {
          log.push('D');
          return x * 2;
        });
        offs.push(double.subscribe(() => {}));
        log.length = 0;
        for (let index = before; index < total; index++) {
          plain(names[index]!, index === adder % Math.max(total, 1));
        }
        source.set(value);
        for (const off of offs) {
          off();
        }
        // The derived store computes once, after every listener that the send began with.
        expect(log.filter((entry) => entry === 'D')).toHaveLength(1);
        const at = log.indexOf('D');
        for (const name of names) {
          expect(log.indexOf(name)).toBeGreaterThanOrEqual(0);
          expect(log.indexOf(name)).toBeLessThan(at);
        }
        // A listener added while the send runs hears that send once, with the value of that send.
        expect(added).toBe(total > 0 ? 1 : 0);
        expect(log.filter((entry) => entry.startsWith('late'))).toEqual(
          added === 1 ? [`late:${value}`] : [],
        );
      },
    );
  });

  it('see a store of a second source after the first computes once, in any subscribe order', () => {
    // A derived store of a derived store and the source computes once, after the middle one.
    const source = store(1);
    const log: string[] = [];
    const middle = derived(source, (x: number) => {
      log.push('M');
      return x + 1;
    });
    const top = derived([source, middle], ([a, b]: [number, number]) => {
      log.push(`T${a},${b}`);
      return a + b;
    });
    const off = top.subscribe(() => {});
    log.length = 0;
    source.set(5);
    off();
    expect(log).toEqual(['M', 'T5,6']);
  });
});
