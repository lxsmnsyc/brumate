# Outcome: try-binding-catch

## Built

- `tryCatchesClient` in `packages/brumate/src/graph.ts` counts a binding (insert or attribute) in the `#try` body that calls a function and reads a signal, `let`, module signal or store. The `#try` then ships its `#catch` body and the `t` table entry, so a throw after a write shows the `#catch` body.
- Props and template parameters do not count. The test "ships nothing for a #try that only passes a prop into a call or an operator" and the CatchLeak fixture keep that decision.
- Test: `catches the error of a binding that throws on an update, with no other browser code in the #try` in `packages/brumate/test/resume.test.ts`, fixture `packages/brumate/test/render/tryBindingThrow.brm`. Changeset: `.changeset/try-binding-catch.md` (patch).

## Proof

- base: d6162adf, `pnpm --filter brumate test resume.test.ts -t "no other browser code"` fails: the update throws `Error: bad-2` to `brumate:error`, `.caught` never shows, 5000 ms timeout.
- branch: same command passes.

## Deviations

- None. The `it.fails` pin is not ported (patch section of the brief); the orchestrator flips it on merge.

## Stubs left

- None.

## Gotchas

- `Declaration.plain` means "cannot hold a template call". It does not mean "does not change", so the new check does not use it.
- A `#try` that wraps a signal read through a call now ships its `#catch` body. No fixture or snapshot in the suite changed.

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`: 130 files, 3864 tests pass, no snapshot changed.
- `npx oxlint` on changed files: only existing warnings in resume.test.ts. `oxfmt --check`: pass. `pnpm typecheck`: pass.
- Website check:samples not run (no website docs touched).

## Size

- No client runtime change, so `todos` size is not affected; `pnpm bench` not run. The compiler ships more `#catch` code only for a `#try` whose body has a call binding over a signal.
- Estimated S, actual S.
- Risk estimated medium, measured low: no existing output changed.
