# Outcome: batch-limit-nan

## Built

- `batched` in `packages/brumate/src/runtime/batch.ts` throws a `TypeError` at creation when `limit` is not a positive integer. `Infinity` (the default) stays valid.
- The doc comments of `key` and `limit` say that the default key is JSON and lossy, and that a bad limit throws.
- Patch changeset `.changeset/batch-limit-nan.md`.

## Proof

- base: `304bf708`, `pnpm --filter brumate test batch.test.ts`, the new test fails (no throw for NaN, 0, -1, 1.5, -Infinity).
- branch: same command, 6 tests pass.

## Deviations

- None.

## Stubs left

- None.

## Gotchas

- `limit: 0` and `limit: -1` were clamped to 1 before; they now throw, as the brief asks. Code that passed them breaks at creation.

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`: all pass; `differential-*` failed once under contention with other workers and passed alone (670 tests).
- `npx oxlint`, `npx oxfmt --check` on changed files: clean. `pnpm typecheck`: clean.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
