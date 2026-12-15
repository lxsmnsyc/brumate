import * as fc from 'fast-check';

/** The seed that runs use unless `FC_SEED` sets another one. */
export const defaultSeed = 20261209;
/** The number of cases per property unless `FC_RUNS` sets another one. */
export const defaultRuns = 100;

export interface PropertyOptions {
  /** Cases to run. `FC_RUNS` wins over the default, this option wins over both. */
  runs?: number;
  /** Seed to start from. `FC_SEED` wins over the default, this option wins over both. */
  seed?: number;
}

function readNumber(name: string, fallback: number): number {
  const value = process.env[name];
  if (value === undefined || value === '') {
    return fallback;
  }
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) {
    throw new TypeError(`${name} must be an integer, got "${value}"`);
  }
  return parsed;
}

/**
 * Runs a property over generated values. The predicate may be async. A failure
 * prints the seed and the shrunk case, and the rerun command.
 */
export async function assertProperty<T>(
  arbitrary: fc.Arbitrary<T>,
  predicate: (value: T) => void | Promise<void>,
  options: PropertyOptions = {},
): Promise<void> {
  const seed = options.seed ?? readNumber('FC_SEED', defaultSeed);
  const numRuns = options.runs ?? readNumber('FC_RUNS', defaultRuns);
  const property = fc.asyncProperty(arbitrary, async (value) => {
    await predicate(value);
  });
  const details = await fc.check(property, { seed, numRuns });
  if (!details.failed) {
    return;
  }
  // Report the seed, the shrunk case and the error of the shrunk case.
  const lines = [
    `Property failed after ${details.numRuns} runs and ${details.numShrinks} shrinks.`,
    `Seed: ${details.seed}. Rerun with FC_SEED=${details.seed}.`,
    `Shrunk case: ${fc.stringify(details.counterexample)}`,
  ];
  const cause = details.errorInstance;
  if (cause instanceof Error) {
    lines.push(`Error: ${cause.message}`);
  }
  throw new Error(lines.join('\n'), { cause });
}
