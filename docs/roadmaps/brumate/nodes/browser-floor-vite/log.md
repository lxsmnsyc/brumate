# Log: browser-floor-vite

- Base 52d2b252. Before the change: `pnpm test:scripts` 19 passed, `pnpm check:browsers` 6 shipped and 7 dev-only.
- The root does not depend on Vite. The test resolves `vite` from `packages/brumate/package.json` (8.3.4), so `package.json` and the lockfile do not change and the test follows the Vite that brumate installs.
- The test compares the oldest version of every `browserslist` entry, not the BCD floor, so an added browser without BCD data fails too.
- Checked that the test fails: `firefox >= 113` gives `1 failed | 24 passed` (expected 114, got 113); `safari >= 16.5` gives the same count (expected 16.4, got 16.5). Restored, 25 passed.
- `--files` now also runs the scan, to list the ignore comments. Checked with a `--dist` folder that holds one comment.
- Self-review against the brief: two lint findings in the new tests (`expect` with a message, a nested helper), both fixed.
