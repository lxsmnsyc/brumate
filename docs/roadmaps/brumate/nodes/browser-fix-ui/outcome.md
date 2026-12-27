# Outcome: browser-fix-ui

## Built

- `pnpm check:browsers` reports no violation under `packages/ui/src`.
  - `packages/ui/src/CalendarGrid.brm`: `calendar.ariaLabel || ''`. `calendar` is the `CalendarState` store, not an `Element`. The script reads the left side of `||` as guarded, in source and in built output. `.filter(Boolean)` drops the empty string, so the label is the same.
  - `packages/ui/src/ColorWheelTrack.brm`: an ignore comment on `forced-color-adjust`, which only matters in forced-colors mode.
- No changeset: nothing a user can see changes.

## Proof

- base: 50a2624a, `pnpm check:browsers`: 5 shipped violations, with `CalendarGrid.brm:52:10` and `ColorWheelTrack.brm:81:5`.
- branch: the same command: 3 shipped violations, none under `packages/ui`. `pnpm check:browsers --files` lists the ignore comment.
- built: a scratch app with `ColorWheel`, `ColorWheelTrack`, `Calendar` and `CalendarGrid`, `vite build --app`, then `pnpm check:browsers --dist <app>/dist`. With the base CalendarGrid.brm: 24 built violations, one of them `ariaLabel`. With the branch: 23, no `ariaLabel`. No report for `forced-color-adjust` in either.

## Deviations

- `ariaLabel` is not renamed. `CalendarState` is public (`@brumate/ui/calendar.ts`, given by `CalendarContext`), so a rename would break users.

## Stubs left

- None.

## Gotchas

- `pnpm check:browsers` still exits 1 until browser-fix-runtime lands: `runtime/client/updates.ts:1152:80` (`Symbol.dispose`) and `runtime/view-transitions.ts:159:7` and `160:7` (`startViewTransition`).
- An ignore comment clears only the source scan. A minifier drops it, so a JS site needs a guard that the script reads.
- `forced-color-adjust` is in the CSS file that the app build emits. The check does not read the CSS of a build, so the source comment is enough.
- The built output of the scratch app reports 20 `[api] role` sites (`api.Element.role`, Firefox 119) that no source scan shows: `Link`, `MenuItem`, `NavigationTreeItemLink` and `ToggleButton` 1 each, `TokenInput` 16. All are false positives, traced by the review: 5 read `.role` on the merged attributes object that the compiler writes for an element with a spread (`mergeAttributes` returns a plain object), and 15 read `field.role` of the store in `TokenInput.brm:221`, which the compiler repeats in each update function. The source scan misses them because it does not read markup, and it does not see `x["role"]`. The base reports the same sites. The node browser-check-built clears them.
- The other 3 built sites are `Symbol.dispose` and `startViewTransition` (browser-fix-runtime).

## Proposed learnings

- None.

## Verification

- `pnpm build`: pass.
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test:scripts`: pass.
- `packages/ui` suite in two shards of 2 workers, 850 tests, at a load average near 25: 39 failed (timeouts, `waitFor` and errors after them) in 16 files. The 16 files rerun alone: 130 of 132 passed. The last two files, each alone: passed.
- After the review fix: `pnpm lint`, `pnpm format:check`, `pnpm typecheck` pass. The `packages/ui` calendar, date and color tests: 17 files, 188 passed. `calendar.test.ts` checks a grid label with an `aria-label` (`.grid`) and without one (`.second`).
- `pnpm check:browsers`: exit 1 with the 3 runtime sites above.

## Size

- Estimated S, actual S.
- Risk estimated medium, measured low. The diff is one `|| ''` and two comments.
