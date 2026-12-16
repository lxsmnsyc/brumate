# Outcome: ui-token-tokenize-normalize-first

## Built

- `tokenize` in `packages/ui/src/token-field.ts` now runs `normalize` on its input first, so adjacent text segments match as one text.
- New test in `packages/ui/test/token-field.test.ts`.
- Patch changeset `.changeset/ui-token-tokenize-normalize-first.md`.

## Proof

- base: 6bd6452b, `pnpm --filter @brumate/ui test token-field.test.ts`: the new test fails (`[text "@", text " "]` with `\S+` finds no token).
- branch: same command passes (token-field tests: 21 passed).

## Deviations

- None.

## Stubs left

- None.

## Gotchas

- The branch started behind the base by two commits; fast-forwarded before work.
- The `it.fails` pin flip stays with the orchestrator.

## Proposed learnings

- None.

## Verification

- `pnpm --filter @brumate/ui test token-field`: pass. oxlint, oxfmt --check on changed files: pass. Typecheck: see report.

## Size

- Estimated S, actual S. Risk estimated low, measured low.
