# Outcome: ui-keep-style-loop

## Built

- `keepStyle` (`packages/ui/src/position.ts`) keeps each value as written and as the style read it back after the write. The observer writes a property again only when the read differs from the kept read. A rewritten or refused value no longer loops. A new `style` attribute that drops or changes a kept property still gets the value back.
- Two tests in `packages/ui/test/position.test.ts`: a style that rounds lengths as Chromium 111 does, and a refused value. The mock style stops accepting writes after 20, so a loop fails on the count and does not hang.
- `fit()` in the same file keeps `max-height` as the style reads it back, apart from the text it asked for, so it no longer takes its own value for the author's.
- Patch changeset `.changeset/ui-keep-style-loop.md`.

## Proof

- base: b79fe21b, `pnpm --filter @brumate/ui test position` with the new tests: 2 failed, 21 writes against 1. `pnpm e2e --chrome 111 --only ui`: 12 passed, 1 failed (Popover, the page did not answer in 180 s), 48 skipped.
- branch: the unit file passes (18 tests). In 111, Popover and the later overlay steps pass.
- `fit()`, base b79fe21b: the test `sets max-height again when the engine rewrote the last one` reads `80.189px` for `280.189px`. In Chromium 159 and 111, a `position.ts` page with a 720 px viewport, trigger moved from 100.3125 to 300.3125 px: `max-height` stays 569.564px while `--available-height` is 369.564px, and the overlay ends at 908 px. Branch: 369.564px, ends at 708 px.
- An author's `max-height` in the same page is kept when set inline before the first placement (also one the engine rewrites) and when set by a stylesheet. A refused inline value counts as none. One set after the first placement is replaced by the kept value, on the base and on the branch.

## Same pattern elsewhere

No other observer writes a value and compares it with what it reads back.

- `fit()` (`position.ts`) had the same mistake outside an observer, in every browser: it compared `element.style.maxHeight` with the written text. Fixed here.

- `keepArrows` and `followViewport` use `keepStyle`, so the fix covers them.
- `setVar` (`packages/brumate/src/runtime/client/page.ts:50`) compares a read with the written text, but runs on updates, not in an observer. A rewritten value is written again on each update. No loop.
- `styled` and `showNode` (`runtime/client/branches.ts`) read `display` on updates, not in an observer.
- The other observers in `packages/ui/src` (`Table.brm`, `Tree.brm`, `GridList.brm`, `toolbar.ts`, `overlay.ts`) and in the runtime do not filter on `style` or compare a value read back from it.

## Chromium 111.0.5563.0, `ui` suite

The e2e files of 85cc751b were used for the runs and are not in the commit. The plain run passed steps 1 to 23, failed step 24 (context menu) and skipped the other 37. The results below are from a second run with a temporary edit of the suite, which dispatched a `contextmenu` event after the `ContextMenu` key: 61 passed, 0 failed.

1. VisuallyHidden: the skip link shows on focus, and a hidden name stays for screen readers: pass
2. Button: presses with a mouse, Enter and Space, once each, and shows its state: pass
3. ToggleButton, Link and Group: pin with Space, follow a link with Enter, focus within: pass
4. TextField: the message of the browser after a submit, with focus on the field: pass
5. TextField: a setter that refuses a letter shows the kept digits: pass
6. TextField with createForm: the errors of the reply, then a post that passes: pass
7. Fieldset: a disabled fieldset disables its fields: pass
8. SearchField: Enter submits, Escape and the button clear: pass
9. Checkbox, RadioGroup and Switch: Space, the arrow keys and a required group: pass
10. Toolbar: the arrow keys move focus, and Tab leaves it from one item: pass
11. Accessibility fixes: a disabled link out of the order of Tab, read-only boxes, descriptions: pass
12. Disclosure and Transition: Enter expands, a link into a collapsed panel opens it, a note fades out: pass
13. Popover: beside its trigger, focus inside, the page inert, nested, then closed: pass
14. PopoverGroup: Tab from a panel to the next trigger keeps it open, opening the next closes it, and an Alert shows its role: pass
15. Modal: the page is inert and does not scroll, focus stays inside, then comes back: pass
16. Sheet: along the start edge, closed by a press outside: pass
17. Tooltip: after a delay on hover, at once on keyboard focus, then the next at once: pass
18. Toast: comes in a landmark, F6 moves focus to it, and its close button gives focus back: pass
19. Toast: closes after its timeout, which stops while the pointer is over it: pass
20. PreviewTrigger: hover and keyboard focus show it, Tab moves in and past it, Escape gives focus back: pass
21. PreviewTrigger: a long press of a touch shows it, and the link does not navigate: pass
22. ListBox: Tab, the arrow keys, typeahead, Space, Shift, and no scroll of the page: pass
23. Menu: ArrowDown opens it, the arrow keys go round, a submenu opens and closes, and Enter acts: pass
24. Context menu: a right click opens it at the pointer, Escape gives focus back, and the context menu key opens it: **fail** at the `ContextMenu` key; pass with a dispatched `contextmenu` event
25. Shortcut: Mod+K opens the dialog, a text field keeps the key, and Mod+K closes it: pass
26. Select: a required one stops its form, the arrow keys open it, and Enter picks an item: pass
27. ComboBox: typing filters, the arrow keys keep focus in the input, and Enter picks: pass
28. Autocomplete: typing filters a menu, the arrow keys move, and Enter acts: pass
29. Tabs: Tab stops at the selected tab, and the arrow keys select: pass
30. Tabs: an indicator with a timing function that has commas slides: pass
31. TagGroup: the arrow keys move between tags, and Delete removes one: pass
32. GridList: rows with Up and Down, controls with Left and Right, and Tab leaves: pass
33. GridList: rows move with a drag of the pointer, and from the keys: pass
34. DropZone: a drop of text reaches onDrop, and a click focuses its button: pass
35. Virtualizer: a long Tree renders the rows in view as it scrolls: pass
36. TokenField: a typed tag becomes a token, and Backspace removes it whole: pass
37. NavigationTree: Tab through the links, Right opens, and the current page: pass
38. Table: rows, cells and headers with the keys, sorting and selection: pass
39. Tree: Right opens, Left closes and moves up, and the chevron toggles: pass
40. NumberField: the arrow keys, the wheel while focused, and a held Button: pass
41. Calendar: the keys move focus, a closed day cannot be picked, and the buttons stop at the minimum: pass
42. DateField: the arrow keys step a segment, digits type and move on, Backspace empties: pass
43. TimeField: the arrow keys step the hour, digits type the minute, and p sets PM: pass
44. DatePicker: the button opens the calendar on the date, the keys pick one, and focus comes back: pass
45. DateRangePicker: the end field steps, and two presses in the calendar pick a range that closes it: pass
46. RangeCalendar: two presses pick a range, the pointer shows it, and a closed day stops it: pass
47. Slider: the keys, a press on the track, and a drag that stops at the other thumb: pass
48. ColorSlider: the keys, a press on the track, and a drag from the thumb: pass
49. ColorArea: the keys, a press on the area, and a drag from the thumb: pass
50. ColorWheel: the keys, a press on the ring, and a drag from the thumb: pass
51. ColorField: hex steps, a typed color commits on blur, and a channel steps in its format: pass
52. ColorSwatchPicker: the keys select, Up and Down move by rows, and a disabled item is skipped: pass
53. ColorPicker: a change in the area shows in the field and the swatch: pass
54. ColorScheme: a choice writes the cookie and the class of <html>, and the server renders it: pass
55. axe-core: an open menu has no violations: pass
56. axe-core: an open select has no violations: pass
57. axe-core: an open combobox has no violations: pass
58. axe-core: a tooltip, a toast and a preview have no violations: pass
59. axe-core: an open modal has no violations: pass
60. axe-core: an open popover has no violations: pass
61. axe-core: the page has no violations: pass

## Deviations

- None.

## Stubs left

- None.

## Gotchas

- In Chromium 111 every write of a custom property makes a mutation record, also an unchanged one.
- Current Chrome rewrites standard lengths too (`top: 123.45678901px` reads `123.457px`). A repeated write of the same text makes no record there.
- A `ContextMenu` key sent by Playwright fires no `contextmenu` event in 111, so that step hides the 37 steps after it in that browser.

## Proposed learnings

- Compare a style value read back with an earlier read, never with the written text | engines rewrite and refuse values | packages/ui, packages/brumate/src/runtime | yes

## Verification

- `pnpm --filter @brumate/ui test`, in three shards: all 82 files passed, 851 tests and 1 expected fail.
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: pass.
- `pnpm e2e --only ui` in the current Chrome: 61 passed.
- `pnpm e2e --chrome 111 --only ui`: see above.
- After the `fit()` fix: the position tests and the 7 test files that use `Popover` pass, and lint, format:check, typecheck and both e2e runs were run again with the same results.

## Size

- Estimated S, actual S.
- Risk estimated medium, measured low. One function in one package, with no forced layout added: each write reads the inline style once.
