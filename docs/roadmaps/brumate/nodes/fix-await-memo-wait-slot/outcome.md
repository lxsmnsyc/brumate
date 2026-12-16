# Outcome: fix-await-memo-wait-slot

## Built

- `packages/brumate/src/codegen/markup.ts`: new `slotlessWait`. Each awaited memo with no slot gets its own wait index past the slots of the scope, in `splitAtAwait` and `awaitMarkup`. `waits.ts` is unchanged.
- Test `shows the value of each of two awaited memos that no update reads` in `packages/brumate/test/resume.test.ts`, with `test/render/WaitTwoConst.brm` and `waitTwoConstHost.brm`. `WaitTwoConst` and `WaitTwoMarkup` are in the skip list of `test/differential/data.ts` (its server render waits for loads that only a test settles).
- Patch changeset `.changeset/await-memo-wait-slot.md`.

## Proof

- base: c6134d01, `pnpm exec vitest run test/resume.test.ts -t "two awaited memos that no update"` in `packages/brumate`: fails, the page shows `ada21 ada21`.
- branch: same command: passes. Compiled output has the waits at slots 0 and 1.

## Deviations

- The `it.fails` pin and `load-starts.test.ts` are not on this branch. The orchestrator flips them after the merge into `feat/invariants`.
- The `awaitMarkup` path has its own test (`WaitTwoMarkup`). It fails on the base too.
- No snapshot changed: no fixture has two slotless awaited memos in one scope.

## Stubs left

- None.

## Gotchas

- Runtime `wait` still reads `scope.s[slot]` for every wait. A compiler that reuses an index for two waits brings the bug back.
- The wait index can be larger than the slot count, so `slots` literals can have leading holes (`[, $$w_second]`).

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`: 3851 passed, 1 failed (the new fixture in the differential test, fixed by the skip entry). `pnpm exec vitest run test/differential`: 634 passed.
- `npx oxlint` on changed files: only existing warnings. `npx oxfmt --check`: clean. `pnpm typecheck`: clean.
- Size: client runtime not changed, so no todos bench. Not run: `pnpm --filter website check:samples`, `pnpm lint`.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
