# Log: browser-fix-ui

- Base 50a2624a. `pnpm check:browsers` reports 5 shipped sites, 2 of them under `packages/ui/src` (CalendarGrid.brm:52:10 `ariaLabel`, ColorWheelTrack.brm:81:5 `forced-color-adjust`).
- `CalendarState.ariaLabel` is public: `@brumate/ui` exports `./*.ts`, and `CalendarContext` gives the state. No rename.
- Review: the ignore comment cleared only the source scan, and a build still reported `ariaLabel`. Replaced with `calendar.ariaLabel || ''`, which the script reads as a guard in both.
- Compiled with `hideNames` (build), the server and render modules of ColorWheelTrack are the same as on the base: `minifyCSS` removes the CSS comment.
