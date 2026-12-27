# Outcome: ui-offscreen-overlays

## Built

- An overlay that hid with an `#offscreen` body opens again from the queued turn of its client callback, after the overlays before it, as on page load. Its `$effect` does not open it. A `queued` signal in `packages/ui/src/ModalOverlay.brm` and `Popover.brm` holds this.
- Tests in `packages/ui/test/overlay-queue.test.ts`: hide and show with two modals, and with a modal and a popover, then Escape on each. A modal that was closed during the hide opens afterwards. The fixture has a new Open button.
- A patch changeset for `@brumate/ui`.

## Cause

- When the body shows again, the runtime runs both the `$effect` and the `$client` callback of each overlay again. On page load the effect does not run.
- The effect of the second overlay ran before its queued turn and called `show` with no wait. The queued turn then found `shown` and did nothing.
- Both overlays were mounted before either made the page `inert`. Each then made the layer of the other `inert`, and the second could not take focus.
- Proof: a happy-dom run with temporary logs gave that order. The second overlay logged `effect ... shown false`, `show`, and later `queued turn ... shown true`.

## Proof

- base: 7044532c, `npx vitest run test/overlay-queue.test.ts` in packages/ui with the new hide and show tests: 2 failed, 2 passed.
- branch: 5 passed.
- Chrome 159, production build of a temporary app with the two pairs, served by `serveBuild` of `e2e/lib.mjs`, two hide and show rounds:
  - base: both dialogs `inert`, focus on `<body>`, Escape closes neither.
  - branch: as on load. The second dialog has focus, Escape closes it and then the first, and nothing stays `inert`.

## Deviations

- None.

## Stubs left

- None.

## Gotchas

- A body that hides and shows again runs `$effect` again and `$client(..., 'load')` again. On page load only the callback runs.
- Found, not changed: under the Vite dev server, the second of two modals that are open on load sometimes did not take the page (base and branch), because its element was not there one frame after `mounted = true`. The production build did not show it.
- Overlays that open in the same step on the client do not use the queue. Two with `isOpen` in one `#if` work. Two that are already there and that one click opens both end `inert`, on base and branch. The node `ui-overlays-open-together` has this.

## Proposed learnings

- What runs after its siblings on page load must also do so after an `#offscreen` body shows | the effect and the client callback both run then | packages/ui | yes

## Verification

- `npx vitest run --maxWorkers=2` in packages/ui: 88 files, 924 passed, 1 expected fail.
- `pnpm typecheck`, `pnpm check:browsers`, `npx oxlint`, `npx oxfmt --check`: pass.
- `pnpm e2e --only ui`: 62 passed.

## Size

- Estimated S, actual S.
- Risk estimated medium, measured low. The same small change in two components.
