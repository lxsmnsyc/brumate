# Outcome: in-order-catch

## Built

- `packages/brumate/src/runtime/server.ts`: in the in-order render, the `#catch` bodies go into the page after `inlineBodies` has put the bodies in place, not into the shell before. A `#try` that sits in a `#loading` body is not in the shell, so its catch was never found.
- `packages/brumate/test/order.test.ts` and `test/render/inOrderCatch.brm`: an example of the smallest input. `test/differential/data.ts` skips the fixture (only the test settles its promises).
- `.changeset/in-order-catch.md`: patch for `brumate`.

## Proof

- base: 3297a22a, `pnpm vitest run test/order.test.ts` in `packages/brumate`: 1 failed. The page was `<p class="head">head first</p><!--b0.0:0--><!--l0.0.0--><i>wait</i><!--/l--><!--/b-->`, with no `<u>caught</u>`.
- branch: the same command, 8 passed.

## Deviations

- The `it.fails` pin on `feat/invariants` is not touched (the brief moves that to the orchestrator).

## Stubs left

- None.

## Gotchas

- The settle function of the fixture rejects a promise on purpose, so the test prints the logged `Error: boom` on stderr in dev mode.

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`: 131 files, 3890 tests passed (after `pnpm build`).
- `pnpm --filter brumate test differential`: one failure on the first run, passed on rerun alone (port 3000 contention).
- `pnpm typecheck` pass. `npx oxlint` on the changed files: 0 errors (two warnings that were already there). `npx oxfmt --check` pass.
- Client runtime not changed, so no size run.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
