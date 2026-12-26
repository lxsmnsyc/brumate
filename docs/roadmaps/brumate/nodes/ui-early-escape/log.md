# ui-early-escape

## Proof on 4d47af46

- Held every `requestAnimationFrame` back in the tests, then pressed Escape once the overlay was in the page.
- `npx vitest run test/tooltip.test.ts` in packages/ui: the tooltip stayed, and in a popover the popover closed instead.
- With the old sources and the final tests, `popover`, `tooltip` and `preview` had 7 failures and 57 passes. With the fix, 64 pass.

## Notes

- A part inside `#if` or `#portal` is not in the page when the write returns. In Popover it is not there after `flush()` or a microtask. So both listeners start before the element exists and take an ID.
- The same probe found the gap in modal and non-modal popovers and in `ModalOverlay`. Previews do not have it.
- `page.unmount()` of `brumate/testing` does not run `$client` cleanups. The leak tests remove the part with `#if`.

## ModalOverlay

- Added to the node on the orchestrator's request. With frames held, 7 new tests in `modal.test.ts` failed with the old file.
- A modal that Escape does not close listens too and does nothing, so the parent does not close in the first frame.
- Submenu probe (not committed): Escape in the first frame closes the parent menu with the submenu.

## Review fixes

- `overlay-queue.test.ts`: with `queueLoad`, a second overlay removed before its turn left one listener. Both cases failed before the `gone` flag.
- A second Escape during the leave of a modal that never took focus did not reach the popover around it. Both tests in `modal.test.ts` failed before the stop in `hide`.
- The reopen test in `popover.test.ts` fails without the `stopEscapeOutside` in `escapeOutside`.
