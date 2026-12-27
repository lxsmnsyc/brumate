# Outcome: browser-111-gaps

## Built

- `website/src/live/run.ts` adds `Headers.getSetCookie` when the browser has none, with one entry per cookie. `getSetCookie` came in Chrome 113 (`@mdn/browser-compat-data` 8.1.12).
- `website/ui/demos/SelectionIndicatorToggleDemo.brm` uses `--accent-fill` and `--on-accent`, with the system colors as fallbacks and in forced colors. In forced colors the focus outline is `CanvasText`; before, it was `Canvas` on a `Canvas` page and did not show.
- No containment CSS and no docs sentence about view transitions. See below.

## View transitions need no `contain` in Chrome 111

Do not add `contain: layout` or `contain: paint` for Chrome 111, and do not write that it needs them.

- The test build of browser-old-engines is Chromium 111.0.5563.0, a main-branch snapshot that is older than any released Chrome 111. It skips a transition when a named element has no paint or layout containment, and logs `Aborting transition. Element must contain paint or layout for view-transition-name`.
- The check was removed on the 111 release branch in 111.0.5563.22. The first stable Chrome 111 was 111.0.5563.64. The message is in `view_transition_style_tracker.cc` at tag 111.0.5563.0 and not at .22 or .64.
- So the finding holds only for builds before 111.0.5563.22. The acceptance lines of the brief that ask for containment and for docs about it are wrong.

## Proof

- base: b79fe21b, `pnpm e2e --chrome 111 --only transitions,website,tracker` (e2e files of 85cc751b). `getSetCookie is not a function` in 4 docs pages.
- branch: the same command, run on the first version of this node, which also had containment CSS. No `getSetCookie` error. It was not run again after the containment CSS was removed.

## Chromium 111.0.5563.0

Expected on this build, from the snapshot-only check and the suites, not from a run of the final commit:

- `transitions`, `website` and `tracker` steps that cross a named element log `Aborting transition` and fail. This is the snapshot, not Chrome 111.
- `transitions` also cannot read the pseudo-element names there: `effect.pseudoElement` has no name.

A build of the 111 release branch, .22 or later, is needed to run these suites as a test of Chrome 111.

## Deviations

- The brief's containment CSS and docs are not done, for the reason above.
- "The `transitions` suite passes in Chromium 111" is not shown.

## Stubs left

- None.

## Gotchas

- `e2e` uses the 111.0.5563.0 snapshot (`OLD_CHROMES` in 85cc751b). It is stricter than any released Chrome 111.

## Proposed learnings

- Check that a failure in an old-browser snapshot also shows in a released build before writing CSS or docs for it | a snapshot can hold a check that never shipped | e2e, website/docs | no

## Verification

On the final code, rebased on 9bd90dac:

- `pnpm e2e --only website` in Chrome 159: 81 passed.
- `pnpm --filter website test` (345 passed), `check:samples` (72 samples, 0 problems) and `build`, `pnpm --filter brumate test skill` (101 passed), `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: pass.
- `/ui/selection-indicator` in Chrome 159 with `forcedColors: 'active'`, light and dark: the focus ring shows on the selected item and on another item.
- The split of the `getSetCookie` shim, run in Node on three cookies with an `Expires` date: it matches the native `getSetCookie`.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
