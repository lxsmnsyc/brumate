# Outcome: ui-skill-audit

## Built

`packages/ui/skills/brumate-ui/` (`SKILL.md` and its ten references) was read against `packages/ui/src` and the package exports (`./*.brm`, `./*.brm.ts`, `./*.ts`) on `batch/brumate-release-0.10`, and against the ui guides in `website/ui`, which docs-audit fixed. Wrong text was fixed in place. A gap that needs a code change is listed under Findings.

First, a script listed every name in backticks outside code blocks and looked for it in `src`. All names exist, except words that are not code names (`defaultValue` and `defaultSelected`, which the skill says do not exist, `npx`, `brumate-tsc`, `z-index`, `light-dark` and the like). Then each claim below was checked by hand against the props types, the doc blocks and the tests of the parts.

A patch changeset for `@brumate/ui` is in `.changeset/ui-skill-audit.md`, because the skill ships in the package (`files` holds `skills`).

## Per file: checked and changed

- `SKILL.md`: the imports per file, no barrel, the `.ts` helpers (`toastQueue` in `toast.ts`), the field context, `slot`, the one state prop and the four shapes, the handler names, `prevent` and `stop` on DOM events, the error of `onPress:prevent`, the type error of a wrong prop, keys as `id`, `as` and `ref`, `#template` render props, the `data-*` attributes, the overlay layer, the checking commands. No change.
- `references/composition.md`: the `TextField` props that go to the input (`TextField.brm` own props), `validationBehavior` with `native` as default (`TextField.brm:146`), `validate`, `Form` with `validationErrors`, `Button` `type`, the `Select` and `ComboBox` shapes, `SelectValue`. Changed: the list of fields with the same shape. `Slider` has no `Text` or `FieldError` context (it holds `Label`, `SliderOutput`, `SliderTrack`), and `TokenField` has no `FieldError` context. Added `DateRangePicker`.
- `references/slots-and-contexts.md`: each slot in the table against the `slots` of the part that gives it (`TextContext`, `ButtonContext`, `HeadingContext`, `CheckboxContext`, `DateInput` slots), the two error texts of `slots.ts:36-37`, `slot={null}` (`slots.ts:21`), the default slot, `ColorPicker`. No change.
- `references/state.md`: the state table against `state.md` of the ui guides and each part's props, the reset lists against the parts that call `onFormReset`, the change handler order, refused writes against `showKept` in `fields.ts:155`. Changed: added the `ColorScheme` `value` row. The reset list names `ColorField`, `ColorSlider`, `ColorArea` and `ColorWheel` in place of "the color fields and sliders", and the list of parts that do not reset adds `ToggleButtonGroup`, `RangeCalendar` and `Autocomplete`, as the guide does. The bullet that said a refused edit of a `TextField` or `SearchField` keeps the typed text was stale: both call `showKept` (`TextField.brm:251-256`, `SearchField.brm:101-106`), which puts the kept text back. Only a request that decides later leaves the typed text until it settles.
- `references/as-and-ref.md`: the parts with `as` and their default element, from each `<Name>Props<T extends AsTarget = '…'>`, `Heading` `level`, `Separator` vertical, `Link` without `href`, `role="button"` on a `Button` that is not a button (`Button.brm:195`), the `ref` element types (`test/props-types.ts`), the wrong block for `ref=button`. Changed: added `Alert`, `ColorScheme` and `PopoverGroup` to the `div` parts. The gaps were stale: live attributes reach a component in `as` (`as-live-props`, tests in `as-controls.test.ts:88` and `as-collections.test.ts:166`), and a `#template` that names the component only in `as=` imports it (`template-value-imports`, `as-collections.test.ts:185`). The `$signal<any>()` advice went too: a component target gives the element of its own `ref` (`ref-from-as`). The one gap left is a `ToastRegion` with a component in `as`, which keeps a toast after it leaves (`it.fails` at `as-controls.test.ts:209`).
- `references/templates.md`: `items` and `item` on `ListBox`, `GridList`, `Tree`, `NavigationTree`, `Table` with `TableBody` `item`, `rowHeight` (`ListBox`, `GridList`, `Table`, `Tree`), `Virtualizer`, `SelectValue` `render` with `selectedKey`, `selectedText`, `isPlaceholder`, `ToastRegion` `queue` and `toast`, `QueuedToast<T>`, `toastQueue<T>(name).add(content, options)`. No change.
- `references/styling.md`: each `data-*` attribute against the parts that write it, the custom properties (`Popover.brm`, `position.ts`, `Meter.brm`, `ProgressBar.brm`, `ModalOverlay.brm`), the transition attributes (`Transition.brm:63-64`). Changed: `data-open` is also on `DateRangePicker` and on a `MenuItem` with an open submenu (`MenuItem.brm:166`). `Modal` takes `transition` too.
- `references/collections.md`: the selection props (`disallowEmptySelection` on `GridList`, `ListBox`, `Menu`, `TagGroup`, `Table`, `ToggleButtonGroup`, `Tree`), `hasLabel` and `hasDescription`, `TabPanel` rendering only the selected panel and the first tab as default (`Tabs.brm:53`), `isRowHeader`, `allowsSorting`, `onRowAction`, `onRemove`, `listData` and `treeData` with `append`, `remove`, `move`, `removeSelectedItems`. Changed: `onAction` of a `MenuItem` takes no key (`MenuItem.brm:21`); only the `Menu` one gets the key.
- `references/overlays.md`: `Popover` modal by default and `isNonModal`, `Placement` values (`position.ts:7`), `shouldFlip`, `offset`, `crossOffset`, `containerPadding`, `data-layer`, `isDismissable` and `isKeyboardDismissDisabled` (both `false` on `Modal` and `ModalOverlay`), `data-modal-overlay`, `data-modal`, `Sheet` `side` and `isDismissable` default `true`, `data-sheet`, `data-side`, `TooltipTrigger` `delay` 1500, `Transition` `show` and `unmount`. No change.
- `references/dates-and-colors.md`: date strings, `minValue`, `maxValue`, `isDateUnavailable`, `onFocusChange` of `Calendar`, `startName` and `endName` of `DateRangePicker`, the `DateInput` slots, `ColorChannel` and `ColorSpace` (`color.ts:12-23`), hex editing of `ColorField`, `ColorSlider` falling back to its channel name. Changed: what each color part holds. `ColorSlider` holds a `Label`, `SliderOutput` and `SliderTrack` with a `ColorThumb`, and `ColorWheel` holds a `ColorWheelTrack` and a `ColorThumb` and needs `outerRadius` and `innerRadius`.
- `references/i18n.md`: `I18nProvider` `locale` (default `en-US`), `timeZone`, `strings`, `getDateStrings`, the keys of `DateStrings` (`date-strings.ts:23-44`), the tables `de`, `fr`, `es`, `ja`, `zh`, `zh-Hant` and the `zh-TW`, `zh-HK`, `zh-MO` mapping, `formatOptions` on `NumberField`, `Meter`, `Slider` (and `ProgressBar`). No change.

## How the code blocks were checked

`packages/ui/test/skill.test.ts` compiles the skill's blocks. Each `brm` block is written to `test/.output/skill/`, with `@brumate/ui/` imports turned into paths in `src`, then compiled by the plugin and rendered on the server. The test also runs `brumate-tsc` over the blocks. A `wrong: message` block must fail to compile with that message, and a `type-error: TSxxxx` block must fail the type check with that code. The test also checks that every import names a file in `src`, that links resolve, and that no other library is named. Run with `npx vitest run test/skill.test.ts` in `packages/ui`: 108 passed, before and after the edits. No block changed.

## Deviations

- None.

## Stubs left

- None.

## Gotchas

- The name scan only finds whether a token exists somewhere in `src`. A prop named on the wrong part passes it, so the per-part checks above were done by hand.

## Findings for the orchestrator

1. `ToastRegion` with a component in `as` keeps a toast on screen after it leaves (`packages/ui/test/as-controls.test.ts:209`, `it.fails`: "The toasts are the children of the component, which do not update when a toast leaves"). This is the children-re-render issue of core. The skill now names it as the one gap of a component in `as`.
2. `Slider` gives no `Text` description slot and no `FieldError` context, and `TokenField` no `FieldError` context, while the other fields do. If they should, it is a code change in `Slider.brm` and `TokenField.brm`. The skill now says what the code does.

## Proposed learnings

- When a fix lands for a gap that a skill names, grep the skills for the gap's text | the as-component gaps stayed in the skill for a month after `as-live-props` and `template-value-imports` | `packages/*/skills` | no

## Verification

- `npx vitest run test/skill.test.ts` in `packages/ui`: 108 passed.
- `npx vitest run test/as-controls.test.ts test/as-collections.test.ts` in `packages/ui`: 30 passed, 1 expected fail (the `ToastRegion` gap).
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck` at the root: pass.
- `check_prose.py` on the changed references and the changeset: no errors. Long-sentence warnings remain on lists of part names.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
