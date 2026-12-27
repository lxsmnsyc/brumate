# Outcome: simplify-ui-rest

## Built

- `packages/ui/src/internal/disabled.brm.ts` (`inheritDisabled`): the `DisabledContext` read of 28 parts.
- `packages/ui/src/internal/presence.brm.ts` (`presence`): the mount signals, the effect, the client callback, `change` and the cleanups of Popover and ModalOverlay. `show` and `hide` stay in the parts.
- `interact`: every callback is optional, and the parts pass no empty functions.
- Switch passes `isDisabled` to `box` without a second memo.

## Lines

Net in `packages/ui/src`: 132 lines removed (400 removed, 268 added, of which 156 are the two new files).

| File (`packages/ui/src`) | Before | After |
| ------------------------ | ------ | ----- |
| Popover.brm              | 450    | 357   |
| ModalOverlay.brm         | 336    | 243   |
| internal/row.brm.ts      | 122    | 110   |
| Column.brm               | 180    | 172   |
| Tab.brm                  | 126    | 118   |
| Tag.brm                  | 199    | 191   |
| Switch.brm               | 217    | 211   |
| CheckboxGroup.brm        | 168    | 164   |
| RadioGroup.brm           | 155    | 151   |
| SearchField.brm          | 182    | 178   |
| Tabs.brm                 | 130    | 126   |
| TokenField.brm           | 146    | 142   |
| ListBoxItem.brm          | 164    | 161   |
| ColorArea.brm            | 467    | 465   |
| ColorField.brm           | 592    | 590   |
| ColorSlider.brm          | 290    | 288   |
| ColorWheel.brm           | 306    | 304   |
| Checkbox.brm             | 295    | 293   |
| ComboBox.brm             | 511    | 509   |
| DateField.brm            | 233    | 231   |
| DatePicker.brm           | 180    | 178   |
| DateRangePicker.brm      | 368    | 366   |
| MenuItem.brm             | 181    | 179   |
| NumberField.brm          | 517    | 515   |
| Select.brm               | 334    | 332   |
| Slider.brm               | 233    | 231   |
| TextField.brm            | 316    | 314   |
| TimeField.brm            | 289    | 287   |
| Button.brm               | 221    | 220   |
| Input.brm                | 101    | 100   |
| Radio.brm                | 182    | 181   |
| Table.brm                | 670    | 669   |
| TextArea.brm             | 81     | 80    |
| ToggleButton.brm         | 113    | 112   |
| ToggleButtonGroup.brm    | 150    | 149   |
| Menu.brm                 | 271    | 271   |
| interact.brm.ts          | 82     | 82    |
| internal/disabled.brm.ts | 0      | 13    |
| internal/presence.brm.ts | 0      | 143   |

## Rows left

- `onPointerCancel: pointerUp` (`box.brm.ts`) and `lostCapture` (`press.brm.ts`): a module function cannot return one local under two keys that a part reads. The second function is needed.
- `keepToolbar` (Toolbar, ToggleButtonGroup): `toolbar.ts` is public, so it needs a new internal file, for under 5 net lines.
- Press and hover chaining of Button and Link: the helper needs 11 parameters and 9 returned names, for under 10 net lines.
- `text-control.brm.ts` (Input, TextArea): the helper and its two destructurings are longer than the lines they replace.
- Read-only input spread (Checkbox, Switch, Radio): dropping the `#if` changes the rendered markers and keeps the input element when `isReadOnly` changes.
- Handler forwarding (PreviewTrigger, TooltipTrigger): a helper in a plain `.ts` file would return closures that the browser cannot resume.
- From the area nodes: `spin-field.brm.ts` and `date-picker.brm.ts`, about 20 and 10 net lines.

## Deviations

- `inheritDisabled` returns the raw value, because the parts combine it in different ways. Fieldset and Form read the context with a default and stay.
- New test in `test/modal.test.ts`: a `TransitionChild` waits for the modal to enter again after it closed. No test showed the `rested` reset. It passes with the base `ModalOverlay.brm`.

## Stubs left

None.

## Gotchas

- A value that a part destructures from a module function is `const` (BRM165). `presence` gives `mount`, `settle`, `startLeave` and `unmount` for the writes of `show` and `hide`. It now clears `shown` and `rested` before it calls `hide`, and sets `shown` before the `show` of a page load.
- State slots and handler numbers of the changed parts have another order or name.

## Proposed learnings

None.

## Verification

- `@brumate/ui` suite: base 88 files, 939 passed, 1 expected fail. Branch: 88 files, 940 passed, 1 expected fail.
- No snapshot changed.
- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: passed.
- `pnpm --filter website check:samples`: 72 samples, 0 problems. Website tests: 345 passed.
- `pnpm e2e --only ui,website`: ui 62 passed, website 81 passed (branch only; the base was not run).
- `pnpm bench --only brumate --scenario todos`: 15.2 kB gzip JS before `load` (37.1 kB raw). The todos app uses no `@brumate/ui` part.

## Size

- `examples/ui` client JS: 953316 to 953606 bytes, gzip 239046 to 238983. Server output: 1324094 to 1328790 bytes, gzip 283449 to 283865.
- The server output grew because each callback left out of `interact` compiles to `const interact_onX = void 0`, which is a slot of the scope. The page of `examples/ui` has 384 more empty slots, 2.5 kB raw and 53 B gzip. An empty function was inlined. The compiler can leave out a slot for an argument that is not given.
- Estimated M, actual M.
- Risk estimated low, measured medium: the open and close lifecycle of Popover and ModalOverlay moved.
