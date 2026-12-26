# Outcome: ui-early-escape

## Built

- `packages/ui/src/Tooltip.brm` listens for Escape before it mounts the tooltip. `listenForEscape(id, close)` and `stopEscape(id)` in `tooltip.ts` hold the listener by the ID of the layer.
- `packages/ui/src/Popover.brm` does the same, so popovers, menus and the other parts built on Popover close on Escape before focus moves into them. A modal popover stops listening once focus is in it, and a non-modal one when it closes.
- `escapeOutside` in `overlay.ts` takes the ID of the layer and returns nothing. `stopEscapeOutside(layerId)` stops it. Both are internal.
- `packages/ui/src/ModalOverlay.brm` does the same, so modals, their dialogs and sheets close on Escape before focus moves in. With `isKeyboardDismissDisabled` it takes the key and stays open, so the overlay around it stays too.
- In `Popover.brm` and `ModalOverlay.brm`, an overlay that is open on load and leaves before its turn no longer opens. Its queued `show` added a listener that nothing removed.
- A modal or modal popover stops listening when its leave starts, so a second Escape reaches the overlay around it.
- A patch changeset for `@brumate/ui`.

## Proof

- base: the sources of 4d47af46 with the tests of this branch, in the modal, popover, tooltip, preview and overlay-queue test files: 17 failed, 79 passed.
- branch: all five files pass.

## Other overlays

- Previews: no gap. `followPreview` starts in the effect of `PreviewTrigger`, and it finds the layer when the key comes. `preview.test.ts` has a test.
- Popovers and menus, modal and non-modal: fixed in `Popover.brm`, with tests.
- Modals, dialogs and sheets: fixed in `ModalOverlay.brm`, with tests. `Sheet` renders a `Modal`, and `Modal` renders `ModalOverlay`. There is no drawer part.
- Select, DatePicker, DateRangePicker and context menus: they open a `Popover` or a `Modal` that the caller or `MenuTrigger` places, so the fix in those files covers them. From the reading of the code.
- ComboBox: it opens a `Popover`, but its trigger is not modal, so `Popover` adds no listener. Focus stays in the input, whose own handler is there before the popover shows. From the reading of the code.
- Toasts close on no Escape.
- Submenus (`SubmenuTrigger.brm`): not changed. A probe on the `menus` fixture opened the submenu with ArrowRight. Escape with the frames held closed the submenu and the parent menu. Escape once focus was in the submenu closed only the submenu. The key is not lost, but it closes more in that first frame.

## Deviations

- `packages/ui/src/ModalOverlay.brm` is outside the owned paths of the brief. It had the same gap, and the goal covers every overlay. The change goes to the maintainer as a pull request.

## Gotchas from the review

- `queueLoad` runs a callback after the overlays before it, which can be after the cleanup of the part. The callback has to check that.
- Two overlays that are open on load under `#offscreen` both come back inert after a hide and a show. A happy-dom probe gave the same states with the sources of 4d47af46. Not checked in a browser.

## Stubs left

- None.

## Gotchas

- An element inside `#if` and `#portal` is not in the page when the write returns, even after `flush()`. A listener that must be there from the start cannot take the element.

## Proposed learnings

- Start a key listener of an overlay before it mounts, and look its element up by ID when the key comes | the element and focus come later | packages/ui | yes

## Verification

- `npx vitest run --maxWorkers=2` in packages/ui: 83 files, 885 passed, 1 expected fail.
- `npx oxlint`, `npx oxfmt --check`, `pnpm typecheck`, `pnpm check:browsers`: pass. The changes add no lint warning. The repo has older ones.
- `pnpm e2e --no-build --only website --chrome 111`: 81 passed, 0 failed, before the review fixes. Three runs before the `ModalOverlay` change also passed.
- `pnpm e2e --no-build --only website,ui` in the current Chrome: website 81 passed, ui 61 passed.

## Size

- Estimated S, actual S. Modals added one file outside the owned paths.
- Risk estimated low, measured low. The same change in three components.
