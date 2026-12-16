# Outcome: devtools-decode-shape

## Built

- `decodeServerRecord` in `packages/brumate/src/runtime/devtools-calls.ts` returns the parse result only when it is a non-array object. Other results (`0`, `null`, `[]`, a string, `true`) give `undefined`.
- Patch changeset `.changeset/devtools-decode-shape.md`.

## Proof

- base: 52519517, `pnpm --filter brumate test devtools-calls.test.ts`. The new test "returns a record or undefined for any header" failed: `decodeServerRecord('0')` returned `0`.
- branch: the same command passes (9 of 9).

## Deviations

- None. The `it.fails` pin flip stays with the orchestrator, as the brief says.

## Stubs left

- None.

## Gotchas

- `skill.test.ts` needs `pnpm build` in a fresh worktree (it runs `packages/tsc/dist`).

## Proposed learnings

- None.

## Verification

- `pnpm --filter brumate test`: 130 files, 3860 tests pass. A first run showed ECONNREFUSED in `differential-1` (port 3000 shared with other workers) and `skill.test.ts` (no build); both pass after a build and a rerun.
- `npx oxlint` on the changed files: one existing shadow warning in the test file at line 209, not from this change.
- `npx oxfmt --check`: pass. `pnpm typecheck`: pass.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
