# Outcome: fix-await-split-hoisted-function

## Built

- `packages/brumate/src/codegen/markup.ts`: new `lateFunctions`. In the render module, a function declaration, or a `const`/`let` holding an arrow or function expression, of the script that uses a name declared after an `await $memo` moves to the start of the `$$b.wait` callback that declares the name. A function that uses a moved function moves with it (fixed point). `emitStatements` skips the moved statements and writes them after the split.
- The names a function uses come from the analysis (`site.reads`, `writes`, `calls`), so a local or parameter that shadows a later name does not count.
- A variable function that code before its new part reads stays in place, with the functions that use it.
- Tests in `packages/brumate/test/resume.test.ts`, fixtures `WaitHoisted`, `WaitHoistedTwo`, `WaitHoistedArrow`, `WaitHoistedShadow`, `WaitHoistedEarly` (each with a `...Host.brm`), both in the skip list of `test/differential/data.ts` (their loads only a test settles).
- Patch changeset `.changeset/await-split-hoisted-function.md`.

## Proof

- base e580e5b8, `pnpm exec vitest run test/resume.test.ts -t "declared before the await"` in `packages/brumate`: fails (timeout; the compiled render throws `ReferenceError` for `count`).
- branch: passes, and `-t "later await"` (two awaits, chained functions) passes. No error event.

## Deviations

- The `it.fails` pin is not on this branch. The orchestrator flips it after the merge into `feat/invariants`.
- Chosen fix is the second option of the brief (move functions), not hoisting `let` of every later declaration: declarations are written in many places and a hoist would need an assignment form for each.

## Stubs left

- A variable function that code before the `await` reads, and that uses a later name, still throws when called after the await. `it.fails` test `moves a variable function that code before the await reads (known gap)`. Needs a decision: both the early read and the later call need the same binding.
- A function that code before the `await` calls and that uses a later name has no binding there. The server hits the temporal dead zone too.

## Gotchas

- Only the render module is affected (`options.functions`), not server functions.

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`: all pass except `differential-1` once with port 3000 contention from other workers; it passes alone (160 passed). `resume.test.ts`: 722 passed, 1 expected fail; `test/differential` alone: 645 passed.
- `npx oxlint` on changed files: existing warnings only. `npx oxfmt --check`: clean after format. `pnpm typecheck`: clean.
- No snapshot changed.
- Size: client runtime not changed, so no todos bench. `check:samples` not run: no docs changed.

## Size

- Estimated S, actual S.
- Risk estimated medium, measured medium: moving a function changes its position only when it uses a later name.
