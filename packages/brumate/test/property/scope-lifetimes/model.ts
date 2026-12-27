import * as fc from 'fast-check';
import type { HostProps } from './pages.ts';

/** One step of a sequence: a click on a button of the host, or on the tick button of a leaf. */
export type Operation =
  | { kind: 'toggle' }
  | { kind: 'inner' }
  | { kind: 'push' }
  | { kind: 'dropFirst' }
  | { kind: 'dropLast' }
  | { kind: 'reverse' }
  | { kind: 'clear' }
  | { kind: 'tick'; pick: number };

export interface Scenario {
  start: HostProps;
  boxed: boolean;
  operations: Operation[];
}

/** The class of the button that each plain operation clicks. */
export const buttons: Record<Exclude<Operation['kind'], 'tick'>, string> = {
  toggle: 'toggle',
  inner: 'inner',
  push: 'push',
  dropFirst: 'drop-first',
  dropLast: 'drop-last',
  reverse: 'reverse',
  clear: 'clear',
};

/** A leaf that is alive in the model: how many times its effect ran. */
interface Instance {
  effectRuns: number;
}

/** The plan of the page as a plain value: no scopes, no DOM. */
export class Model {
  show: boolean;
  inner: boolean;
  rows: number[];
  next: number = 100;
  boxed: boolean;
  /** The leaves and the box that are alive, by name. */
  live: Map<string, Instance> = new Map();

  constructor(scenario: Pick<Scenario, 'start' | 'boxed'>) {
    this.show = scenario.start.startShow;
    this.inner = scenario.start.startInner;
    this.rows = [...scenario.start.startRows];
    this.boxed = scenario.boxed;
  }

  /** The names of the components the markup holds now, in the order of the markup. */
  names(): string[] {
    if (!this.show) {
      return [];
    }
    const names = this.boxed ? ['box'] : [];
    names.push('top');
    for (const row of this.rows) {
      names.push(`row${row}`);
      if (this.inner) {
        names.push(`in${row}`);
      }
      names.push(`after${row}`);
    }
    // `tail` is after the rows, and `end` after `tail`, in a block of its own.
    names.push('tail');
    if (this.inner) {
      names.push('end');
    }
    return names;
  }

  /**
   * The names whose cleanups run when the block closes, in order. Siblings go in the order of
   * the markup, and each goes after what is in it, so the box, which holds the rest, is last.
   */
  closing(): string[] {
    const names = this.names();
    return this.boxed ? [...names.slice(1), 'box'] : names;
  }

  /** The text of the leaves in the page, in order. The box is not a leaf. */
  leaves(): string[] {
    const leaves: string[] = [];
    for (const name of this.names()) {
      if (name !== 'box') {
        leaves.push(name);
      }
    }
    return leaves;
  }

  /** The key that the number of scopes must be a function of. */
  shape(): string {
    return `${this.boxed}|${this.show}|${this.inner}|${this.rows.length}`;
  }

  /**
   * Moves the model to the state the operation leads to. It returns the log entries that the page
   * must add, as a sorted list, and the names whose cleanups run, in a list.
   */
  apply(operation: Operation, picked?: string): { entries: string[]; closed: string[] } {
    const before = new Set(this.live.keys());
    const entries: string[] = [];
    if (operation.kind === 'tick') {
      if (picked !== undefined && this.live.has(picked)) {
        const instance = this.live.get(picked)!;
        if (instance.effectRuns > 0) {
          entries.push(`effect-down:${picked}`);
        }
        entries.push(`effect-up:${picked}`);
        instance.effectRuns++;
      }
      return { entries: entries.toSorted(), closed: [] };
    }
    if (operation.kind === 'toggle') {
      this.show = !this.show;
    } else if (operation.kind === 'inner') {
      this.inner = !this.inner;
    } else if (operation.kind === 'push') {
      this.rows = [...this.rows, this.next];
      this.next++;
    } else if (operation.kind === 'dropFirst') {
      this.rows = this.rows.slice(1);
    } else if (operation.kind === 'dropLast') {
      this.rows = this.rows.slice(0, -1);
    } else if (operation.kind === 'reverse') {
      this.rows = this.rows.toReversed();
    } else {
      this.rows = [];
    }
    const now = new Set(this.names());
    const closed: string[] = [];
    for (const name of before) {
      if (!now.has(name)) {
        const instance = this.live.get(name)!;
        if (instance.effectRuns > 0) {
          entries.push(`effect-down:${name}`);
        }
        entries.push(`client-down:${name}`);
        this.live.delete(name);
        closed.push(name);
      }
    }
    for (const name of now) {
      if (!before.has(name)) {
        entries.push(`client-up:${name}`);
        this.live.set(name, { effectRuns: 0 });
      }
    }
    return { entries: entries.toSorted(), closed };
  }

  /** The entries of the log that the first render adds. */
  start(): string[] {
    const entries: string[] = [];
    for (const name of this.names()) {
      entries.push(`client-up:${name}`);
      this.live.set(name, { effectRuns: 0 });
    }
    return entries.toSorted();
  }
}

function arbitraryOperation(): fc.Arbitrary<Operation> {
  const plain = fc.constantFrom<Operation>(
    { kind: 'toggle' },
    { kind: 'toggle' },
    { kind: 'inner' },
    { kind: 'push' },
    { kind: 'push' },
    { kind: 'dropFirst' },
    { kind: 'dropLast' },
    { kind: 'reverse' },
    { kind: 'clear' },
  );
  const tick = fc.nat(50).map((pick): Operation => ({ kind: 'tick', pick }));
  return fc.oneof({ weight: 5, arbitrary: plain }, { weight: 2, arbitrary: tick });
}

/** A start state and a short sequence of operations. */
export function arbitraryScenario(): fc.Arbitrary<Scenario> {
  return fc.record({
    start: fc.record({
      startShow: fc.boolean(),
      startInner: fc.boolean(),
      startRows: fc.uniqueArray(fc.integer({ min: 0, max: 5 }), { maxLength: 3 }),
    }),
    boxed: fc.boolean(),
    operations: fc.array(arbitraryOperation(), { minLength: 1, maxLength: 8 }),
  });
}
