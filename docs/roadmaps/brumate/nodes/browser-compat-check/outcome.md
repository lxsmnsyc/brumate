# Outcome: browser-compat-check

## Built

- `.browserslistrc`: `cover 95%, not ie 11`.
- `pnpm check:browsers` (`node scripts/check-browsers.ts`, Node 22.18 or later). It reads the floor from `.browserslistrc` with `browserslist`, takes feature data from `@mdn/browser-compat-data` 8.1.12, parses JS and TS with `oxc-parser` and CSS with `postcss`, and prints file, line, column, feature and the first version that has it. Exit code 1 when a shipped or built violation exists. The guard rule is in the script header.
- Options: `--dist <dir>` (repeat) scans the .js files of a build output as `built`; `--files` lists the scanned files; `--json`.
- What it scans: `packages/brumate/src/runtime` files reached from the browser entry modules (49 files, found by imports), `packages/ui/src` (.ts, .css, `<script>` and `<style>` of .brm), and with `--dist` build output. `devtools*` and `devtools-panel/**` are the `dev` class and do not set the exit code.
- `scripts/browsers.test.ts` (19 tests, `pnpm test:scripts`): one violation of each kind (API, syntax, CSS), guarded uses (`typeof`, `??`, `||`, `&&`, `in`, `?.()`) that are not reported, a guard on another name that does not count, and a check that every BCD path of the syntax table exists.
- Not wired into CI (the docs node does that).
- Floor of the query on 2026-12-09, as the script computes it (BCD browsers only): chrome 103, firefox 115, edge 119, opera 138, safari 16.6, safari_ios 15.6, samsung 29, chrome_android 158, firefox_android 161, opera_android 80. UC and QQ have no BCD data and are skipped. Note that desktop Safari is 16.6, not 15.6 as the story says; iOS Safari is 15.6.
- Vite default `build.target`: Vite 8.3.4 (installed in `packages/brumate/node_modules/vite`) uses `'baseline-widely-available'`, which is `['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4']` (`ESBUILD_BASELINE_WIDELY_AVAILABLE_TARGET` in `vite/dist/node/chunks`). That is newer than the floor in Chrome (111 over 103) and iOS Safari (16.4 over 15.6); Firefox 114 is inside it. The plugin sets no target, so the default applies. Vite 7.3.7 also sits in the lockfile for `benchmarks/qwik1`.

## Frozen list of violations

Run at base 44631b18 on `feat/browser-support`, floor above. Shipped class (exit code 1):

- runtime, 3 sites:
  - `packages/brumate/src/runtime/client/updates.ts:1141` `Symbol.dispose` (Chrome 125, Firefox 141, Safari 27.3). Read as a key, so a missing symbol gives `undefined` and no error. Harmless; the fix is a guard or an ignore.
  - `packages/brumate/src/runtime/view-transitions.ts:159` and `:160` `document.startViewTransition` (Chrome 111, Firefox 144, Safari 18). The callers `events.ts:155` and `navigate.ts:63` test `typeof document.startViewTransition` first, so these are caller-guarded. The fix node can guard locally.
- ui, 3 sites (2 real, 1 false positive):
  - `packages/ui/src/token-field.ts:58` regex lookbehind in `new RegExp(...)` (Safari and iOS Safari 16.4). Real: iOS 15.6 throws a SyntaxError when it runs.
  - `packages/ui/src/CalendarGrid.brm:52` `calendar.ariaLabel` (Firefox 119). False positive: `calendar` is the context object of `calendar.ts:75`, not an `Element`. The fix node adds a rename or an ignore.
  - `packages/ui/src/ColorWheelTrack.brm:81` CSS `forced-color-adjust` (no Safari). Progressive: it only matters in forced-colors mode.
- CSS of `@brumate/ui` otherwise: no violation. No `showPopover`, `hidePopover`, `togglePopover`, `popover=` or `:popover-open` exists in runtime or ui (grep and the script both find none), so the 39 uses of `popover` are the `Popover` component.
- All `String.prototype.replaceAll`, `Array.prototype.at`, `Object.hasOwn`, `requestIdleCallback` (`??` fallback), `checkVisibility` (`typeof ... || ...`) are inside the floor or guarded and are not reported.

Dev class (not an exit-code failure), 7 sites in `runtime/devtools-panel/` and `devtools*`: `toSorted` at `activity.ts:298`, `page.ts:91`, `page.ts:154`; `toReversed` at `graph.ts:158`, `issues.ts:162`, `search.ts:55` (all Chrome 110, Safari 16); `ClipboardItem` at `copy.ts:387` (Firefox 127).

Built output (`--dist examples/todos/dist/client --dist examples/view-transitions/dist/client`, after `pnpm build` and the two example builds): the same runtime hits again (`Symbol.dispose`, `startViewTransition` in the `navigate` and `view-transitions` chunks), plus `toReversed` in `examples/view-transitions/src` app code (`Index_*.js`). No syntax violation shows in built output: Vite's default target (Chrome 111, Safari 16.4) does not lower the code, and the source has none past the lookbehind (which sits in `@brumate/ui` and not in these examples). Listed apart as `guarded by a flag in a dependency`: seroval's `Temporal.*` and `Error.stackTraceLimit` in the `rpc` chunk. The `website` build was also scanned and adds only its own code (REPL, compiler, docs demos: `withResolvers`, `getSetCookie`, `Float16Array`, `CompressionStream`, `Element.role`, `ClipboardItem`); it is not a useful gate.

## Deviations

- Added a `test:scripts` script and 6 root dev dependencies (`@mdn/browser-compat-data` 8.1.12, `browserslist` 4.29.6, `oxc-parser` 0.154.0 to match the packages, `postcss` 8.5.34, `vitest` 5.1.2, `@types/node` 24) so the script and its test run at the root. `pnpm-lock.yaml` changed with them.
- `docs/roadmaps/brumate/nodes/browser-compat-check/log.md` records the design choices.

## Stubs left

- None.

## Gotchas

- Member names on an unknown receiver are checked only against a small core set (`Array`, `String`, `Map`, `Set`, `Promise`, `TypedArray`, some DOM nodes, `Headers`, `Range`). Any other type is checked only on a known receiver (`document.`, `window.`, `Object.`, `URL.`). `transition.ready` and iterator helpers are missed on purpose; they collide with user names.
- Syntax is never guarded. A feature used through `new RegExp(string)` is read when the pattern is a string or a template.
- BCD partial implementations count as support (Safari 15.6 class fields).
- The `.brm` `<script>` blocks include code that only the server runs (`$server` bodies). None is reported today.
- `pnpm check:browsers` exits 1 until the fix nodes land. The built-output step needs example builds first, so the docs node picks the folders for CI.
- The build-target node: the Vite default target is above the floor in Chrome (111) and iOS Safari (16.4); the query gives Chrome 103 and iOS 15.6.

## Proposed learnings

- Run `pnpm check:browsers` after a change to shipped client code | the floor moves with browserslist data and new APIs slip in | packages/brumate/src/runtime | yes (CI step in the docs node)

## Verification

- `pnpm test:scripts`: 19 passed.
- `pnpm check:browsers`: runs, exit 1 with the 6 shipped sites above (7 dev-only). The script has no ignore mechanism yet; the fix nodes decide between a guard, a rename and one.
- `node scripts/check-browsers.ts --dist examples/todos/dist/client --dist examples/view-transitions/dist/client`: runs, as above.
- `pnpm lint` (0 errors, warnings only in other files), `pnpm format:check`, `pnpm typecheck`: pass. `tsc --noEmit --strict` on the two script files: pass.
- `pnpm build`: pass.

## Size

- Estimated M, actual M.
- Risk estimated low, measured low.
