# Log: rate-limit-edge-race

## Proof on the base

- Base: d296efbb (release/0.10.1 plus c6134d01 counterName).
- Test: "admits at most 2 * max - 1 in a span of one window when the store counts late at an edge" in `packages/brumate/test/rate-limit.test.ts` (max 1, window 1000 ms, call 1 at 999 ms with its count 4 turns late, call 2 at 1000 ms).
- Command: `pnpm --filter brumate test rate-limit.test.ts`.
- Before the fix: failed, expected 1 fulfilled call, got 2. After: 27 passed.
