# Outcome: browser-floor-vite

## Built

- `.browserslistrc`: `chrome >= 111`, `edge >= 111`, `firefox >= 114`, `safari >= 16.4`, `ios_saf >= 16.4`, the browsers of Vite 8.3.4's default `build.target`.
- `scripts/browsers.test.ts` (25 tests): compares the oldest version of each browser of the query with `resolveConfig(..., 'build').build.target` of the Vite installed in `packages/brumate`. A browser on one side only also fails.
- `scripts/check-browsers.ts`: ignore comments and an exported `readQuery()`.

### Ignore comments

```ts
// browsers-ignore: <reason>
value[Symbol.dispose];
```

```css
/* browsers-ignore: <reason> */
forced-color-adjust: none;
```

- The comment sits alone on the line before the site. In a `.brm` file it goes inside `<script>` or `<style>`.
- It hides every violation that starts on the next line, and nothing else. Two sites on two lines need two comments.
- It does nothing without a reason, after code on the same line, or with a blank line between it and the site. A script needs the `//` form.
- `--files` prints `ignore  <file>:<hidden line>  <reason>` after the file list. `--json` has them in `ignores`.

## Frozen list of violations

Floor: chrome 111, edge 111, firefox 114, safari 16.4, safari_ios 16.4. Base 52d2b252.

Shipped class, 5 sites (exit code 1):

| Site                                                     | Feature                                                 | Missing in                                       | Owner               |
| -------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------ | ------------------- |
| `packages/brumate/src/runtime/client/updates.ts:1152:80` | `Symbol.dispose`, read as a key, no error when missing  | chrome, edge < 125, firefox < 141, safari < 27.3 | browser-fix-runtime |
| `packages/brumate/src/runtime/view-transitions.ts:159:7` | `document.startViewTransition`, tested by the callers   | firefox < 144, safari < 18                       | browser-fix-runtime |
| `packages/brumate/src/runtime/view-transitions.ts:160:7` | the same                                                | the same                                         | browser-fix-runtime |
| `packages/ui/src/CalendarGrid.brm:52:10`                 | `calendar.ariaLabel`, false positive (not an `Element`) | firefox < 119                                    | browser-fix-ui      |
| `packages/ui/src/ColorWheelTrack.brm:81:5`               | CSS `forced-color-adjust`, progressive                  | every Safari                                     | browser-fix-ui      |

The regex lookbehind of `token-field.ts` is inside the floor now.

Dev class, 7 sites (no exit code), all in `packages/brumate/src/runtime/devtools-panel/`:

- `toSorted`: `activity.ts:298:10`, `page.ts:91:19`, `page.ts:154:17` (firefox < 115).
- `toReversed`: `graph.ts:158:50`, `issues.ts:162:19`, `search.ts:55:23` (firefox < 115).
- `ClipboardItem`: `copy.ts:387:41` (firefox < 127).

Built output (`--dist examples/todos/dist/client --dist examples/view-transitions/dist/client`), 6 sites: `Symbol.dispose` once (todos `client` chunk), `startViewTransition` four times (todos `navigate` chunk, view-transitions `view-transitions` chunk), `toReversed` once (app code of `examples/view-transitions`). 20 seroval hits are listed apart and do not set the exit code.

## Deviations

- The brief expected `toSorted`/`toReversed` to drop out. They left the Chrome and Safari columns, but Firefox 114 lacks them (added in 115). All 6 are in the dev class, so the exit code does not change. `ClipboardItem` also stays.
- `--files` runs the whole scan to collect the ignore comments.
- Outside the owned paths: `packages/ui/README.md`, `website/ui/introduction.md` and `website/ui/influences.md` named only the 95% usage rule. They now also name Vite's default target, because `check:browsers` rejects a feature that Firefox 114 lacks even when it passes 95%. The 95% rule itself stays. They also allow a newer feature when the part works without it, as `overlay.ts` does with `checkVisibility`.

## Stubs left

- None.

## Gotchas

- A minifier removes comments. An ignore comment in a source file does not hide the same code in `--dist` output, so `--dist` keeps reporting `Symbol.dispose` and `startViewTransition` unless the code itself is guarded in a way the script reads (see the guard rule in the script header). The story acceptance covers built output.
- `toReversed` in the built `view-transitions` example comes from the example's own source, which no fix node owns.
- CI does not run `pnpm test:scripts`, and `pnpm test` does not include it. The docs node adds the CI step; until then a Vite major bump does not fail a check by itself.

## Proposed learnings

- Run `pnpm test:scripts` after a Vite version change | the query must follow Vite's default target | root | yes (CI step in the docs node)

## Verification

- `pnpm test:scripts`: 25 passed. With `firefox >= 113` or `safari >= 16.5`: 1 failed.
- `pnpm check:browsers`: exit 1 with the 5 shipped sites above, as expected until the fix nodes land. The `verify` line of the brief fails for that reason only.
- `pnpm lint` (0 errors), `pnpm format:check`, `pnpm typecheck`: pass. `tsc --noEmit --strict` on the two script files: pass.
- `pnpm build`, and the builds of `examples/todos` and `examples/view-transitions`: pass.
- Package test suites: not run. No package file changed.

## Size

- Estimated S, actual S.
- Risk estimated low, measured low.
