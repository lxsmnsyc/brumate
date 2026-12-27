# Outcome: ui-reopen-max-height

## Built

- `followTrigger` (`packages/ui/src/position.ts`) keeps, by element, the `max-height` it set and whether it set `overflow-y`. A later follower on the same element takes them off before it reads the author's CSS, if the inline `max-height` is still that value. It reads the CSS on every follower, as before. `stop` removes nothing, so the size does not jump during the leave.
- Component tests in `packages/ui/test/popover.test.ts` reopen the `transition` popover of `test/fixtures/popovers.brm` while it leaves, with the trigger moved: `max-height` follows the new room, a stylesheet `max-height` still wins, an inline one that the author takes off during the leave no longer caps it, and one that the author changes during the leave wins.
- Tests in `packages/ui/test/position.test.ts`: an inline `max-height` of the author wins for a second follower, and a stopped follower writes nothing, also for a change that was waiting.
- Patch changeset `.changeset/ui-reopen-max-height.md`.

## Proof

- base: 9bd90dac `position.ts`, `pnpm --filter @brumate/ui test popover position` with the new tests: 1 failed, 49 passed. `max-height` is `280px` with `--available-height` `480px`.
- branch: the same command, 50 passed.
- A first version (9898ee92) kept whether the author sets `max-height`. The review found that it outlived the author's value. With its `position.ts`, the test `sets max-height when the author takes theirs off before it opens again` fails, and it passes on the base and the branch.

## Deviations

- None. `Popover.brm` did not need a change.

## Stubs left

- None.

## Gotchas

- Which popovers can reach the reopen: one with `transition` that opens again during its leave, by its trigger when it is non-modal, or by its own `isOpen`. A modal popover keeps the page inert until the leave ends, so its trigger takes no press. Without `transition` the element leaves at once, and the next opening makes a new one.
- What the author's CSS sets is read by each follower, not kept by element: it can change while the popover leaves. Only our own writes are kept.
- A `style` prop that gets a `max-height` after the follower has set its own is written over by `keepStyle`, while the popover is open or leaving. The base does the same. The next opening with a new element reads it.
- Two followers on one element write over each other without end. `hold` stops the first one.
- happy-dom has no layout. The tests stub the rectangle of the trigger, and `getAnimations` once `data-leave` is on. The press check of `Button` needs `clientX` and `clientY` inside that rectangle.

## Proposed learnings

- Keep by element what was written to the DOM, and read again what the author set | an overlay can reuse its element, and the author's CSS can change | packages/ui | yes

## Verification

- `packages/ui` suite in 3 shards: 301, 329 and 230 passed, 1 expected fail.
- `pnpm e2e --only ui` in the current Chrome: 61 passed. The reopen itself was not run in a real browser.
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: pass.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low. One function of `@brumate/ui` changed.
