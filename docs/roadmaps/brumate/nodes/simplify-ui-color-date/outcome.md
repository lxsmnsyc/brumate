# Outcome: simplify-ui-color-date

## Built

- `packages/ui/src/internal/color-state.brm.ts` (`colorState`): the working color, its effect, `write`, `commit` and the form reset of ColorSlider, ColorWheel and ColorArea.
- `packages/ui/src/internal/channel-keys.ts` (`keyToValue`): the key table of ColorSlider and ColorArea. ColorWheel wraps the hue and keeps its own.
- DateRangePicker: `createFieldState` builds both field states, and the outer `parseMessages` is gone.
- `packages/ui/package.json`: `"./internal/*": null` is the first entry of `exports`.
- `test/daterangepicker.test.ts`: the segments of both dates have `aria-invalid` and name the error. It passed on the old code.

## Lines

| File                              | Before | After |
| --------------------------------- | ------ | ----- |
| `src/ColorArea.brm`               | 550    | 467   |
| `src/ColorSlider.brm`             | 373    | 290   |
| `src/ColorWheel.brm`              | 363    | 306   |
| `src/DateRangePicker.brm`         | 377    | 368   |
| `src/internal/color-state.brm.ts` | 0      | 83    |
| `src/internal/channel-keys.ts`    | 0      | 37    |

Net in `src`: 112 lines removed.

## Rows left

- `spin-field.brm.ts` (ColorField, NumberField): needs the two error signals, a reset function and four closures. The estimate is about 20 net lines, against a helper of about 90.
- `date-picker.brm.ts` (DatePicker, DateRangePicker): about 46 lines repeat in each. A helper of about 70 lines and two calls saves under 10.

## Deviations

- The disabled read stays in the three color parts, for the cross-group `disabled` row.
- The todos bench was not run, because the todos app uses none of these parts.

## Stubs left

- None.

## Gotchas

- The state slots and handler numbers of the three color parts have another order, because the declarations moved into the helper. The page state has the same length.
- The copy of a `.brm.ts` module drops `type` from its imports, so a build with `verbatimModuleSyntax: true` fails with MISSING_EXPORT, before this node too. `module-script-names` takes both compiler bugs.
- Bug, not fixed, also on `origin/release/0.11`: `expandModules` (`packages/brumate/src/modules.ts`) does not count the imports of `<script module>` as taken names. When a `.brm.ts` function body reads a name that `<script module>` imports, the copy adds a second `import { name }`. For `import type { Color }` the server output fails with PARSE_ERROR, in dev and in build. For a value import every output fails with BRM060. The three color parts no longer import `Color`.

## Proposed learnings

- None.

## Verification

- `@brumate/ui` suite: 88 files, 938 passed, 1 expected fail.
- `pnpm e2e --only ui`: 62 passed.
- `pnpm --filter website check:samples`: 72 samples, 0 problems.
- `pnpm lint` (exit 0), `pnpm format:check`, `pnpm typecheck`: passed.
- An import of `@brumate/ui/internal/*` from `website` fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`.
- No snapshot changed.

## Size

- Estimated M, actual M.
- Risk estimated medium, measured low. The refused-write, picker and form-reset tests cover the moved code.
