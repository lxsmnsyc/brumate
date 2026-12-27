# Outcome: invariants-ui

## Built

- `packages/ui/test/property/`:
  - `support/run.ts`: copy of the seed and `FC_RUNS` handling of `packages/brumate/test/property/support/run.ts` (default seed 20261209, 100 runs, `FC_SEED`, `FC_RUNS`). No cross-package import.
  - `color.test.ts`: `parseColor(formatColor(c, f))` equals `c` within the rounding of each of the 9 formats; whole rgb channels survive hex, hexa and rgb exactly; `parseColor` of any string gives a finite color in range or throws `Invalid color: <text>`; hue stays in 0 to 360 on the same circle angle, and is idempotent on whole degrees.
  - `token-field.test.ts`: `normalize` is idempotent, keeps text and tokens, leaves no empty or adjacent text, and does not change its input; `tokenize` keeps the text, makes no empty token, is idempotent on a normal value, equals `normalize` without a pattern, and equals a naive word-by-word reference.
  - `segments.test.ts`: `parseDateParts` and `createDateString` round-trip for every valid date; the day fits its month; `null` and missing parts give `null`.
  - `style-and-table.test.ts`: `mergeStyle` (the own value wins in the cascade, others of the user stay, `undefined` changes nothing); `nextSort` (new column ascends, same column flips, two presses return); `clampWidth` (in `[min, max]`, idempotent, identity inside, monotone); `cssWidth` (valid length for pixels and percents, none for a fraction).
  - `toast.test.ts`: a model test of `ToastQueue` with generated add, close, clear, pause, resume and tick actions under fake timers, against a list-and-clock reference. Visible toasts never exceed the limit, equal the newest open ones, a closed one never returns, `onClose` runs once per closed toast, and timeouts close by the clock (minimum 5000 ms, pause, waiting toasts). Plus two example tests (pause ends with the last toast, no timeout stays open).
- `packages/ui/package.json`: `fast-check` 4.11.0 as devDependency (shared path). `pnpm-lock.yaml` updated.
- No file under `packages/ui/src` changed. `inventory.md` has no rows for `@brumate/ui`, so it is unchanged.

## Counterexamples and proposed fix nodes

Each is pinned with `it.fails` (seed 20261209). None is a security weakness.

| id                                | priority | area                                   | input                                                                                      | expected                                                                                                                                                  | found                                                              |
| --------------------------------- | -------- | -------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| ui-color-nonfinite-input          | could    | `color.ts` `tryParseColor`, `rgbToHsl` | `parseColor('hsl(1e999, 0%, 0%)')`; `{rgb, [0, 0, 6.3e-322], alpha 0}` formatted as `hsla` | reject non-finite numbers in `tryParseColor`; guard the saturation when the chroma is tiny in `rgbToHsl`                                                  | NaN hue; `hsla(240, Infinity%, 0%, 0)`, which `parseColor` rejects |
| ui-token-tokenize-normalize-first | should   | `token-field.ts` `tokenize`            | `[text "@", text " "]`, pattern `\S+`                                                      | same tokens as `[text "@ "]`: call `normalize(segments)` at the start of `tokenize` (a contenteditable holds adjacent text nodes after a paste or an IME) | no token, since a match does not cross segments                    |

## Deviations

- The brief says hue lands in `[0, 360)`. The code keeps exactly 360 as 360 (the range of the hue channel is 0 to 360). The tests check `[0, 360]` and the same angle. Decide whether 360 should wrap.
- The color round-trip uses thousandths for channels, so no denormal values; the denormal case is pinned apart.
- There is no property for an invalid regular expression pattern in `tokenize` (it throws a SyntaxError; the docs do not say).
- `table.test`-style names are combined: `style.ts` and `table.ts` share `style-and-table.test.ts`.

- Hue one ulp below 0 normalizes to 359.99999999999994 and then to 0. This is the same angle, not a bug. No `it.fails`; the properties check `[0, 360]` and the same angle. 360 stays 360 (the slider maximum).
- `parseDateParts` throws on a malformed string. The value of a field is `YYYY-MM-DD` or null (`website/ui/date-field.md`), so the throw is kept as documented, and a passing test pins it.

## Stubs left

- None.

## Gotchas

- `oxlint` forbids `expect` inside conditionals and tests without `expect`. Keep checks in helper functions outside `it`, and compute the expected value first.
- `pnpm --filter @brumate/ui typecheck` needs `pnpm build` in the worktree first (`packages/tsc/dist`).
- The model property alone (100 runs) did not catch a pause that survives the last close; an example test covers it. At 2000 runs the model catches it.
- Style properties need few property names, or the own and user styles never collide.

## Proposed learnings

- Generate from a small set of names when a property depends on two inputs setting the same key | random names never collide, so the mutation survives | packages/ui/test/property | no
- Keep `expect` out of conditionals and loops with branches; compute the expected value first | oxlint vitest rules fail the lint | packages/*/test | yes

## Verification

- `pnpm --filter @brumate/ui test property`: 5 files, 34 passed, 3 expected fail, about 0.5 s (default 100 runs).
- `FC_RUNS=2000 pnpm --filter @brumate/ui test property`: same counts, about 0.6 s.
- `oxlint packages/ui/test/property`: clean. `pnpm format:check`: pass. `pnpm --filter @brumate/ui typecheck` (after `pnpm build`): pass.
- 18 mutations of `packages/ui/src` (see `log.md`): all caught; four survived at first and were fixed in the tests.
- `pnpm --filter @brumate/ui test` once: 87 files, 880 passed, 4 expected fail (one is not mine), about 20 s.

## Size

- Estimated M, actual M.
- Risk estimated low, measured low.
