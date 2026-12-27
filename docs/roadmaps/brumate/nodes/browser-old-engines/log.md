# Log: browser-old-engines

- Worktree from 375475b2. `pnpm install --frozen-lockfile`, `pnpm build` pass.
- Attach proof, before any change: `@puppeteer/browsers@3.3.1 install chromium@1097594` (111.0.5563.0, mac_arm). playwright-core 1.64.1 launched it, clicked, read the console and took a screenshot.
- Revisions with a build per platform, at or before the branch point 1097615: Mac_Arm 1097594, Mac 1097561, Linux_x64 1097615. Only Mac_Arm ran.
- Firefox, macOS 27.2.1 arm64, stock builds from `@puppeteer/browsers`:
  - 114.0.2, playwright-core 1.64.1 `firefox.launch`: `Timeout 30000ms exceeded` (no juggler).
  - 114.0.2 and 115.47.0esr, puppeteer-core 26.3.0: `Timed out after 30000 ms while waiting for the WS endpoint URL to appear in stdout!`.
  - 114.0.2 alone with `--headless --screenshot`: no screenshot, no profile files. `sample` shows the main thread waiting in an AppKit event loop.
  - 162.0.2 with the same puppeteer script: launches, clicks and reads. So the machine and the script work, and the old builds do not start.
- Added `--chrome 111` to `e2e/run.mjs`, `installOldChrome` to `benchmarks/harness/chrome.mjs`.
- Full runs in 111 showed five findings, in outcome.md. The first `ui` run hung on a looping renderer, so `e2e/lib.mjs` got a step limit and a limit on saving the HTML.
- Default `pnpm e2e` passes: 220 steps.
- Rebased on 9bd90dac. A review found that findings of the snapshot need a check against released 111. No released 111 has an official download. Added `--chrome 113` (Chrome for Testing 113.0.5672.63) and compared Chromium sources at the release tags.
- With position.ts of b79fe21b, the popover hangs in the 111 snapshot and passes in 113.
- Review fixes: the `ContextMenu` case is a limit of Chrome on macOS, not of automation; the dispatch is now for macOS before 147 only, so that a broken key path still fails in current Chrome. Also `--help`, a shadowed name, install errors, and a stuck page skips its later steps.
