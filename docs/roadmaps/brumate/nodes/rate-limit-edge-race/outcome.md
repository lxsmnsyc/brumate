# Outcome: rate-limit-edge-race

## Built

- `packages/brumate/src/runtime/rate-limit.ts`: `startCount` and `readCount`. A check notes its `increment` per store and counter name until the store answers. A later check reads the last window only after the counts of this process for that counter have landed. `counterName` from c6134d01 is kept.
- The doc comment of `rateLimit`, `website/docs/security.md` and `website/docs/reference-security.md` state the bound: up to `2 * max - 1` calls in a span of one window, at most `max` in one aligned window, 5 calls in 10 seconds for `rateLimit.strict`.
- Test "admits at most 2 * max - 1 in a span of one window when the store counts late at an edge" in `packages/brumate/test/rate-limit.test.ts`.
- Patch changeset `.changeset/rate-limit-edge-race.md`.

## Proof

- base: d296efbb, `pnpm --filter brumate test rate-limit.test.ts`: the new test fails, expected 1 admitted call, got 2.
- branch: same command, 27 passed.

## Deviations

- The fix covers calls in one process. Calls on two servers with a store that is not ordered can still overshoot by one, since no process sees the other's pending count. A store with atomic `INCR` orders them.

## Stubs left

- None.

## Gotchas

- The orchestrator flips the `it.fails` pin on `feat/invariants` after the merge of main.
- `test/rate-limit.test.ts` drives the clock with a queue of two values, so the order of the clock reads is the order of calls.

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`: all files pass; differential files run alone, 670 passed. Under load from other workers, differential and a few browser-like tests timed out in the first run.
- `npx oxlint` and `npx oxfmt --check` on changed files: clean. `pnpm typecheck`: clean after `pnpm build`.
- No client runtime change, so no size run.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
