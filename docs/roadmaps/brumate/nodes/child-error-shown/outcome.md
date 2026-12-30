# Outcome: child-error-shown

## Built

- `analyzeProjectDefers` in `packages/brumate/src/project.ts` skips a component that has errors. Dev, build and `brumate check` then report the error of that file.
- Tests in `packages/brumate/test/project-error.test.ts`. Changeset `.changeset/child-error-shown.md` (patch).
- The other lookups per file in `project.ts`, `vite.ts` and `check-command.ts` allow a missing entry or read a map that holds every file. None needed a change.

## Proof

- base: 6b86300a, `pnpm exec vitest run test/project-error.test.ts` in `packages/brumate`: 6 of 7 fail with `Cannot read properties of undefined (reading 'has')`.
- branch: the same command, 7 pass.

## Deviations

- The test of an analysis error passed before the fix. An analysis error is a diagnostic, so the file stays in the maps. Only an error that the parser throws caused the crash.

## Stubs left

- None.

## Gotchas

- `analyzeProjectProps` and `analyzeProjectDefers` leave out a file that does not parse, while the `files` they get still holds it. A lookup by the target of an import must allow that.

## Proposed learnings

- A lookup of the result of another file allows a missing entry | a file with errors has none | packages/brumate/src/project.ts | no

## Verification

- Full brumate suite, `pnpm build`, `pnpm typecheck`, oxlint, `oxfmt --check`, `pnpm --filter website check:samples`.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
