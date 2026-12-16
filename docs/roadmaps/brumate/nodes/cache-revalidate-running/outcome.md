# Outcome: cache-revalidate-running

## Built

- `cached` in `packages/brumate/src/runtime/cache.ts` keys the shared `running` map by call key plus the tag versions. A call after `revalidate(tag)` starts its own run.
- Test "does not join a run that started before revalidate" in `packages/brumate/test/cache.test.ts`.
- Changeset `.changeset/cache-revalidate-running.md` (patch).

## Proof

- base: `95bf5a44`, `pnpm --filter brumate test cache.test.ts`: the new test fails with `expected 1 to be 2`.
- branch: same command, 21 tests pass.

## Deviations

- The `it.fails` pin on `feat/invariants` is not touched. The orchestrator flips it after `main` merges into that branch.

## Stubs left

- None.

## Gotchas

- A run that began before a revalidation still writes its result to the store when it ends. It carries the old tag versions, so a reader sees it as stale and runs again. It can replace a fresher entry, which costs one extra run, never stale data.

## Proposed learnings

- A test of a shared run waits one timer turn before it ends the first run | else the first run ends before the second call looks for it and the test passes on the bug | packages/brumate/test | no

## Verification

- `pnpm --filter brumate test cache skill`, `resume.test vite.test devtools.test` and `differential` each pass alone. A full parallel run failed in resume, vite, devtools, differential and skill under load while other workers ran and `pnpm build` rewrote dist; each passes alone.
- oxlint, oxfmt --check and `pnpm typecheck` pass.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
