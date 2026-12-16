# Outcome: compile-script-syntax-codes

## Built

- `parse` in `packages/brumate/src/oxc.ts` reports an oxc syntax error as `Syntax error in the script code: <oxc message>`. The catalog entry BRM218 in `src/error-catalog.ts` matches it, so `withCode` adds `[BRM218]`. The place stays the one of oxc.
- BRM218 is in `test/error-codes.json`, `skills/brumate/references/errors.md` and `website/docs/errors.md`.
- Patch changeset `.changeset/script-syntax-error-code.md`.

## Proof

- base: 26e53547, `npx vitest run test/diagnostics.test.ts -t "syntax error in a script"` fails: `Unexpected token (Test.brm:1:17)` has no code.
- branch: the same command passes for five inputs (instance script, const without initializer, bad escape, bad assignment target, markup expression).

## Deviations

- The message gains the prefix `Syntax error in the script code: `. No other code changes. The `it.fails` pin on `feat/invariants` is flipped by the orchestrator, as the brief says.

## Stubs left

- None.

## Gotchas

- The oxc message for `"\u{"` is `Invalid escape sequence`, not `Invalid Unicode escape sequence`.
- `UPDATE_SKILL=1` must run for `test/check-command.test.ts` (error-codes.json, website page) and `test/skill.test.ts` (skill errors.md).

## Verification

- `pnpm --filter brumate test`: all pass except `differential-*` runs that hit ECONNREFUSED on port 3000 when run with other workers. After the test fix, the files that touch the change (diagnostics, check-command, skill, parser) pass: 249 tests.
- `npx oxlint` on changed files (only existing warnings), `npx oxfmt --check`, `pnpm typecheck`, `pnpm --filter website check:samples` pass.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
