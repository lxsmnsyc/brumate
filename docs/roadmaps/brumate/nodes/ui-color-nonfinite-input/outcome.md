# Outcome: ui-color-nonfinite-input

## Built

- `tryParseColor` in `packages/ui/src/color.ts` returns `undefined` when a number of the function form overflows to Infinity (the three channels and the alpha).
- `rgbToHsl` gives saturation 0 for a chroma below 1e-9 and keeps the divisor at 1e-9 or more, so the saturation is finite.
- Tests: `describe('non-finite numbers')` in `packages/ui/test/color.test.ts`. Patch changeset `.changeset/ui-color-nonfinite-input.md`.

## Proof

- base: 6bd6452b, `pnpm --filter @brumate/ui test color.test.ts`: 2 failed, 29 passed.
- branch: same command: 31 passed. `pnpm --filter @brumate/ui test color`: 10 files, 138 tests passed.

## Deviations

- None.

## Stubs left

- None.

## Gotchas

- Component color tests need `pnpm build` first (they import `brumate/dist`).

## Proposed learnings

- None.

## Verification

- ui color tests, `oxlint` and `oxfmt --check` on changed files pass. `pnpm typecheck` result in the report.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
