# Outcome: open-close-one-task

## Built

- `portalTo` in `packages/brumate/src/runtime/client/inserts.ts` does nothing when its scope is gone.
- `packages/brumate/test/property/update-order/burst.test.ts`: clicks that come in one task, with a `#portal` in an `#if`, a `#for` and a `#key`, a text, an attribute, and an effect that writes a signal twice in one run.
- `packages/ui/test/overlay-twice.test.ts` with `fixtures/overlay-twice.brm`: ModalOverlay and Popover, two presses in one task, before and after a full open and close.
- A patch changeset for `brumate`. No file of `packages/ui/src` changed, so the queue of `ui-overlays-open-together` is as it was.

## Cause

- The runtime, not the component. `#portal (target)` in markup that the browser renders is a `template b-client="load=…"`. The loader runs it later (`packages/brumate/src/runtime/boot.ts`, `onBlock`), through `handle` (`runtime/client/handlers.ts`), which reads the scope when it is called and runs the callback after the handlers before it and after its code.
- A block that closed in between had destroyed that scope. `handle` only skips a scope that was already gone at the call. `portalTo` (`runtime/client/inserts.ts:21`) then added the body to its target for a dead scope, and no close removes it.
- The `#if` did see the second write. `$client` callbacks and effects already skip a gone scope in `effect` (`runtime/client/updates.ts`). `portalTo` was the callback that did not.
- Smallest page: a button that toggles `open`, and `#if (open) { #portal ("body") { <p/> } }`. No effect and no ui part is needed. A plain `#if` closes correctly.
- Solid 1.9.5 fills a `Portal` from an effect that the component owns, and a disposed owner runs none of its queued effects. The fix gives the same rule.

## Why the properties did not find it

- The update order pages had no `#portal`. The `scope-lifetimes` properties have portals but wait for the page between two events.

## Proof

- base: 9c311771. `burst.test.ts` fails, shrunk to `[[["direct","direct"],["direct"]]]`: `a`, `b` and `direct` stay in the page. `overlay-twice.test.ts`: 2 failed.
- branch: `burst.test.ts` 2 passed, `overlay-twice.test.ts` 2 passed.
- Chrome, Nitro build of `examples/ui` with a temporary route, every script but the entry 2 s late, two mouse presses 200 ms apart, three runs each for a modal and a popover. base: one layer left in the page in 6 of 6 runs. branch: none in 6 of 6, and the overlay opens again.

## Deviations

- None.

## Stubs left

- None.

## Gotchas

- Code that a `template b-client` runs can start after its block closed. A new runtime function that such a callback calls must skip a gone scope.
- Delaying every script in a browser test also delays the entry, and presses before it are lost.

## Proposed learnings

- A callback that runs after markup is inserted checks `scope.gone` before it writes to the page | its block can close first | packages/brumate/src/runtime/client | yes

## Verification

- `packages/brumate`: 235 files, 4554 passed, 5 expected fail. `test/property/update-order` again after the last test edit: 34 passed.
- `packages/ui`: 89 files, 940 passed, 1 expected fail.
- `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm check:browsers`: pass.
- `pnpm bench --only brumate --scenario todos`, JS before `load`: base 15,545 B gzip, branch 15,543 B. The todos app has no `#portal`, so no size change.

## Size

- Estimated M, actual S. The fix is one guard.
- Risk estimated medium, measured low. Only a `#portal` whose scope was destroyed behaves differently.
