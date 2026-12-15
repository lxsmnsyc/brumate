import { effect, get, memo, pass, set } from '../../../src/runtime/client/updates.ts';
import { modules, scopes } from '../../../src/runtime/client/state.ts';
import type { ClientModule, Scope } from '../../../src/runtime/client/state.ts';
import { compute, formatRun, nodeCount } from './model.ts';
import type { Graph, Values, Write } from './model.ts';

/** What the real runtime did in one pass. */
export interface Driven {
  values: Values;
  /** The runs in the order they happened, as `formatRun` prints them. */
  log: string[];
}

interface Driver {
  id: string;
  log: string[];
}

let next = 0;
const drivers = new Map<Graph, Driver>();

/**
 * Registers a module for a graph, as the compiler writes one: the table `g` lists, for each slot,
 * the memos and effects that read it, and each update calls `memo` or `effect` of the runtime. The
 * rank of a memo is its node number, so a memo comes after every memo it reads.
 */
function register(graph: Graph): Driver {
  const driver: Driver = { id: `drive-${next++}`, log: [] };
  const states = graph.states;
  const module: Record<string, unknown> & ClientModule = {
    id: driver.id,
    props: {},
    g: { 1: {} },
  };
  const readersOf = (node: number): [number, string][] => {
    const list: [number, string][] = [];
    for (const [index, reads] of graph.memos.entries()) {
      if (reads.includes(node)) {
        list.push([1, `m${states + index}`]);
      }
    }
    for (const [index, reads] of graph.effects.entries()) {
      if (reads.includes(node)) {
        list.push([1, `e${states + graph.memos.length + index}`]);
      }
    }
    return list;
  };
  for (let node = 0; node < states + graph.memos.length; node++) {
    module.g[1]![node] = readersOf(node);
  }
  for (const [index, reads] of graph.memos.entries()) {
    const node = states + index;
    module[`m${node}`] = (scope: Scope): void => {
      memo(scope, node, () => {
        const inputs = reads.map((read) => get(scope, read) as number);
        driver.log.push(formatRun(graph, { node, inputs }));
        return compute(inputs);
      });
    };
  }
  for (const [index, reads] of graph.effects.entries()) {
    const node = states + graph.memos.length + index;
    const name = `e${node}`;
    module[name] = (scope: Scope): void => {
      effect(scope, name, () => {
        const inputs = reads.map((read) => get(scope, read) as number);
        driver.log.push(formatRun(graph, { node, inputs }));
      });
    };
  }
  modules.set(driver.id, module);
  return driver;
}

/**
 * Runs one pass of the runtime: a scope that holds the values `before`, and the writes made with
 * `set` inside `pass`, as the code of a handler does. With `read`, the handler then reads that
 * node with `get`. No page and no DOM are involved.
 */
export function drive(graph: Graph, before: Values, writes: Write[], read?: number): Driven {
  let driver = drivers.get(graph);
  if (!driver) {
    driver = register(graph);
    drivers.set(graph, driver);
  }
  const scope: Scope = { id: `${driver.id}-scope`, k: 1, m: driver.id, s: [...before] };
  scopes.set(scope.id, scope);
  driver.log = [];
  try {
    pass(() => {
      for (const write of writes) {
        set(scope, write.state, write.value);
      }
      // A handler that reads a memo after its writes: the read settles the memos that wait.
      if (read !== undefined) {
        get(scope, read);
      }
    });
  } finally {
    scopes.delete(scope.id);
  }
  return {
    values: scope.s.slice(0, nodeCount(graph) - graph.effects.length) as Values,
    log: driver.log,
  };
}

/** Forgets the modules of the graphs that were driven. */
export function release(): void {
  for (const driver of drivers.values()) {
    modules.delete(driver.id);
  }
  drivers.clear();
}
