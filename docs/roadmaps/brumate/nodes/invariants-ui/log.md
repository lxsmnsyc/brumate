# Log: invariants-ui

## 2026-12-16

- Started from `origin/feat/invariants` (ccf2a4e1). No property tests existed for `packages/ui`. `invariants-inventory` has no rows for `@brumate/ui`, so no `covered by` column to update.
- Setup: added `fast-check` 4.11.0 (the version of `packages/brumate`) as a devDependency of `packages/ui`, and copied `support/run.ts` from `packages/brumate/test/property/support/run.ts` to `packages/ui/test/property/support/run.ts`. No cross-package import. Seed default is 20261209, `FC_SEED` and `FC_RUNS` work as in brumate.
- The folder runs in happy-dom (the config of `packages/ui`). `ToastQueue` needs `document` and `CSS.escape`, which happy-dom has. Fake timers (`vi.useFakeTimers`) mock `Date` too, which the toast timer reads.
- Files: `color.test.ts`, `token-field.test.ts`, `segments.test.ts`, `style-and-table.test.ts`, `toast.test.ts`.
- Findings of the first runs (seed 20261209), all pinned with `it.fails`:
  - `hsl(1e999, 0%, 0%)`: the number is Infinity, `Infinity % 360` is NaN, so the hue is NaN. Found as `hsba(1e999, 0, 0)` by `FC_RUNS=3000`.
  - `rgb(0, 0, 6.3e-322)` as `hsla`: the saturation is Infinity, and the text `hsla(240, Infinity%, 0%, 0)` is no color.
  - Hue `-2.8421709430404014e-14`: the first pass gives 359.99999999999994, a second pass gives 0.
  - `tokenize` on `[text "@", text " "]` with `\S+`: no token, but with `[text "@ "]` there is one.
  - `parseDateParts('')` and any malformed string throw.
- Design notes:
  - The hue of exactly 360 stays 360 in `normalizeHue`, since the range of the hue channel is 0 to 360. The brief says `[0, 360)`. The tests check `[0, 360]` and that the angle is the same on the circle. Not listed as a counterexample, since the code means it. Decide in the fix node of the hue whether 360 should wrap.
  - Colors in the round-trip generator are thousandths, so no channel is a denormal number. The denormal case is pinned apart.
  - `cssWidth` gives `undefined` for a fraction (`1fr`), as its doc says. The property reads "valid length for every size that has one".
  - A pattern that is no regular expression makes `tokenize` throw a SyntaxError. The docs of `pattern` do not say what happens, so there is no property for it.
  - The toast model mirrors the rule "the pause ends when the last toast closes" (a comment in `close`). It does not model a `pauseAll` on an empty queue followed by an add: the queue stays paused until `resumeAll`. The UI cannot do this, since the region needs a toast.
- Toast model: `Reference` keeps a list of open toasts (newest first) with time left. A tick advances the clock by the smallest time to the next timeout, closes the due toasts, and repeats. `onClose` must report each closed toast exactly once.

## Mutations

Each change was made in `packages/ui/src`, the folder run, then restored with `git checkout -- <path>`.

| #   | file           | change                                                               | result                                                                                                                           |
| --- | -------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1   | toast.ts       | `visibleToasts` slices `max + 1`                                     | caught (model)                                                                                                                   |
| 2   | toast.ts       | no minimum of 5000 ms for a timeout                                  | caught (model, shrunk to add with timeout 0 and tick 1)                                                                          |
| 3   | toast.ts       | the pause does not end when the last toast closes                    | survived the model at 100 runs, caught by the example test added for it, and by the model at 2000 runs                           |
| 4   | toast.ts       | `run` resumes the timer of index `<= max`                            | caught (model)                                                                                                                   |
| 5   | toast.ts       | `run` resumes `index < max + 1` (rerun after a refactor of the test) | caught (model)                                                                                                                   |
| 6   | color.ts       | `formatColor` rounds the hue to 1 digit                              | caught (round-trip)                                                                                                              |
| 7   | color.ts       | `normalizeHue` without the `+ 360`                                   | caught (round-trip, whole degrees)                                                                                               |
| 8   | color.ts       | hexa alpha divided by 256                                            | caught (round-trip, exact hexa)                                                                                                  |
| 9   | color.ts       | `tryParseColor` throws a TypeError for text longer than 40           | caught (any string)                                                                                                              |
| 10  | token-field.ts | `normalize` keeps empty text                                         | caught (normalize, tokenize)                                                                                                     |
| 11  | token-field.ts | `tokenize` without the lookahead for a space                         | caught (reference, word still typed)                                                                                             |
| 12  | style.ts       | `mergeStyle` puts the own style first                                | survived with random property names (no two equal), caught after the names came from five words. Caught again after the refactor |
| 13  | table.ts       | `nextSort` always descends on the same column                        | caught                                                                                                                           |
| 14  | table.ts       | `clampWidth` as `max(min(w, max), min + 1)`                          | caught                                                                                                                           |
| 15  | table.ts       | `cssWidth` returns any truthy size                                   | caught (fraction)                                                                                                                |
| 16  | segments.ts    | `createDateString` clamps the day to 28                              | caught                                                                                                                           |

Mutation 3 and 12 first survived and the tests were strengthened (an example test and a narrow set of property names).

## Lint

`oxlint` flags `vitest/no-conditional-expect` and `expect-expect` in the test files, which the brumate property tests avoid. The checks sit in functions outside the `it` callbacks (`runModel`, `checkParse`, `findLooseText`) and compute the expected value before one `expect`.

## Review fixes

- Added alpha values of 1.5 to 150% to `arbColorLike` and an example `rgba(0,0,0,5)`. Mutation: alpha `clamp(..., 0, 2)` in `tryParseColor` is caught by both. Restored.
- Added an example test for `resumeAll` (pause, add, tick, resume, tick). Mutation: remove `this.run()` from `resumeAll` is caught at the default run. Restored.
- Dropped the `it.fails` for the hue one ulp below 0 (same angle). `parseDateParts` malformed input now has a passing test that it throws.
- The `toEqual(maybe)` line in `checkParse` is labeled a consistency check.
