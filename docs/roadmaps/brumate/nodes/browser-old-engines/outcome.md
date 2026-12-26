# Outcome: browser-old-engines

## Built

- `pnpm e2e --chrome 111` and `--chrome 113` run the suites in an old Chrome and print the version. `installOldChrome` and `OLD_CHROMES` are in `benchmarks/harness/chrome.mjs`.
- `111`: Chromium snapshot 111.0.5563.0 (revisions: macOS arm64 1097594, x64 1097561, Linux x64 1097615). `113`: Chrome for Testing 113.0.5672.63, the first stable 113. No released 111 has one: Chrome for Testing answers 404 for 111 and 112.
- The first use downloads with `npx @puppeteer/browsers@3.3.1` into `~/.cache/brumate-browsers` (about 250 MB for each build). `pnpm install` downloads nothing. No dependency was added.
- `--chrome 111` is the build for the floor. 113 is past `Headers.getSetCookie` and the `keepStyle` loop, two faults that released 111 has. The one snapshot-only rule is handled in the suites.
- Suite changes for old builds: on macOS, a dispatched `contextmenu` event before Chrome 147, which ignores the `ContextMenu` key, view transition names read from `animationName` and unnamed `old`/`new` counted (up to 113), and no animation checks under the containment rule (before 111.0.5563.22). The checks in current Chrome are the same.
- `e2e/lib.mjs`: a step fails after 10 minutes, and saving the HTML of a failed page after 10 s. Without this a page in an endless loop hung the run.
- `e2e/README.md`: the "Old browsers" section.

## Findings

| Finding                                                       | Released versions                                                  | 111 snapshot | 113 release |
| ------------------------------------------------------------- | ------------------------------------------------------------------ | ------------ | ----------- |
| 1. `keepStyle` loop freezes the tab (position.ts of b79fe21b) | Real in 111, by source. Gone in 113. Fixed by 9bd90dac.            | hangs        | passes      |
| 2. View transitions skipped without `contain`                 | Snapshot only. Removed in 111.0.5563.22.                           | skipped      | runs        |
| 3. `headers.getSetCookie is not a function` in live samples   | Real in 111 and 112.                                               | fails        | passes      |
| 4. Low contrast in the `/ui/selection-indicator` demo, dark   | Real in 113. Likely in 111 too.                                    | fails        | fails       |
| 5. Chrome on macOS ignores the `ContextMenu` key              | Real for macOS users before 147. brumate does nothing wrong.       | yes          | yes         |
| 6. `effect.pseudoElement` has no `(name)`                     | Real in 113 and, by review, in released 111. Only a test reads it. | yes          | yes         |

- 1: `css_variable_data.cc`, `css_variable_data.h`, `css_custom_property_declaration.cc` and `abstract_property_set_css_style_declaration.cc` are the same in the tags 111.0.5563.0, .64 and .146, and all four differ in 113.0.5672.63. In 113 a custom property reads back as written.
- 2: the message `contain paint or layout` is in `view_transition_style_tracker.cc` at 111.0.5563.21 and not at .22.
- 3: `headers.idl` has no `getSetCookie` at 111.0.5563.146 and has it at 113.0.5672.63. The samples run `brumate/server` in the browser (`website/src/live/run.ts`). The node browser-111-gaps fixed 3 and 4.
- 5: in `web_frame_widget_impl.cc`, the menu key is handled under `#if !BUILDFLAG(IS_MAC)` at 146.0.7680.0, and on macOS too at 147.0.7727.0. The review read the guard from 111. The review also says that the key works on Linux in 111 and 113; no Linux run was made here.
- 4: the demo uses the system colors `Highlight` and `HighlightText`. 111 and 113 both give `rgb(181, 213, 255)` and white in dark.

## Results

All on macOS arm64, on the code of a16378f8 (with `ui-keep-style-loop`, `browser-111-gaps` and `ui-reopen-max-height`).

- `pnpm e2e --chrome 111`, all suites: 220 steps passed. Transitions in this build check the DOM and the names, not the animations.
- `pnpm e2e --chrome 113`, all suites: 220 steps passed.
- `pnpm e2e` in current Chrome, all suites: 220 steps passed.

Before `browser-111-gaps` (on 9bd90dac), `website` failed these steps in 111, and the last one also in 113:

- `/docs/async-data: 5 live samples render` (finding 3)
- `/docs/forms: buttons in samples click` (3)
- `/docs/observability: buttons in samples click` (3)
- `/docs/server-functions: buttons in samples click` (3)
- `/docs/forms: bad input shows both field errors` (3)
- `/ui: the utility pages have their examples, with no accessibility violations` (4)

## Firefox: out

Stock Firefox does not start a remote protocol here (macOS 27.2.1, arm64).

- 114.0.2 with playwright-core 1.64.1: `browserType.launch: Timeout 30000ms exceeded` (no juggler, as expected of a stock build).
- 114.0.2 and 115.47.0esr with puppeteer-core 26.3.0: `TimeoutError: Timed out after 30000 ms while waiting for the WS endpoint URL to appear in stdout!`.
- 114.0.2 with `--headless --screenshot`: no screenshot and no profile files. The main thread waits in an AppKit event loop.
- 162.0.2 starts, clicks and reads with the same puppeteer script.

The likely cause is the old build on this macOS. Linux was not tried. Porting the suites to puppeteer is also more than this node. The Firefox builds were deleted.

## Not covered

- A released 111 or 112. The statements about them come from the Chromium source and the review.
- Safari 16.4: no run, by the maintainer's choice. `pnpm check:browsers` is the only check.
- Firefox 114.
- Chrome on macOS x64 and Linux x64.

## Deviations

- The time limits in `e2e/lib.mjs` were not in the brief.

## Stubs left

- None.

## Gotchas

- A failed step skips the rest of its flow.
- The `/ui` sidebar step takes about 27 s, and took over 180 s at a load average of 32.
- A background command of an agent gets `SIGTERM` when the agent ends its turn.

## Proposed learnings

- Check a finding of a Chromium snapshot against the release tags before reporting it | snapshots lack release branch fixes | e2e | no

## Verification

- The three full runs under Results.
- After the review fixes: `--only ui,transitions` passes (61 and 7 steps) with `--chrome 111`, `--chrome 113` and in current Chrome. In current Chrome the `ContextMenu` key fires `contextmenu`, so nothing is dispatched; in 111 and 113 on macOS it fires none.
- `pnpm lint` (0 errors), `pnpm format:check`, `pnpm typecheck`, `pnpm build`: pass.

## Size

- Estimated M, actual M.
- Risk estimated medium, measured low. The change is in e2e only.
