---
id: browser-old-engines
title: Run the e2e smoke tests in the oldest Chrome and Firefox of the floor
status: done
spent: 449104
priority: must
type: feature
story: browser-support
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: M
risk: medium
spike: false
verify:
exclusive: [e2e-browser]
fulfilled_by:
gate: false
owns:
  - e2e/**
  - benchmarks/harness/chrome.mjs
shared: []
reserves: []
provides: []
depends_on:
  - on: browser-fix-runtime
    kind: hard
    why: the smoke run in Chrome 111 should not meet a known violation
  - on: browser-fix-ui
    kind: hard
    why: the ui suite runs in the old engines too
---

# Run the e2e smoke tests in the oldest Chrome and Firefox of the floor

## Goal

`pnpm e2e` can run its suites against an old browser build: Chrome at the floor (111, or the closest build that downloads) and Firefox 114 (or ESR 115). A failure in either shows a use that the lint missed.

## Context

- Source: story [browser-support](../browser-support/brief.md). The floor is Vite's default `build.target` since 2026-12-15 (Chrome 111, Firefox 114, Safari 16.4 with Vite 8). The e2e suites use `playwright-core` 1.64.1 with a Chrome found by `benchmarks/harness/chrome.mjs` or `CHROME_PATH`. Playwright bundles only current engines, but `CHROME_PATH` already lets any Chromium binary run.
- Options surveyed (2026-12-09):
  - Old Chromium: Chrome for Testing starts at 113. For Chrome 111 use a Chromium snapshot by revision, downloaded with `@puppeteer/browsers` 3.3.1 (`install` with `browser: 'chromium'` and a build ID). Playwright can drive it with `executablePath` only when the protocol still matches. The worker tests this first, and falls back to the oldest Chrome for Testing build if Playwright cannot attach.
  - Firefox 114 (ESR 115 is the closest ESR): `@puppeteer/browsers` downloads old Firefox builds. Playwright cannot drive stock Firefox (it needs its patched build). `puppeteer-core` 26 can through WebDriver BiDi, but Firefox 114 and 115 have partial BiDi. Treat Firefox as best effort: if the e2e helpers (`e2e/lib.mjs`) cannot be ported in M effort, record it in `outcome.md` and keep Chrome only.
  - Safari is out of scope: the maintainer chose lint only (2026-12-15, `questions.md` of the story). Do not add a cloud service.
- Downloads go to a cache folder outside the repo. Nothing is downloaded by `pnpm install`.

## Acceptance

- [ ] `pnpm e2e --only todos,ui,transitions` passes in the old Chrome build selected by an option documented in `e2e/README.md`.
- [ ] Default `pnpm e2e` behavior is unchanged.
- [ ] The Firefox result is in `outcome.md`: passing, or the reason it is out (with the error).
- [ ] `outcome.md` says which build was used and what could not be covered (Safari).
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass. Run `pnpm e2e` alone, it holds the browser.

## Sizing

Uncertainty high (old engines with Playwright), context medium, blast radius low (e2e only). One high is L by the rubric, but the Firefox part is optional, so the node is M with the scope above.

## Notes for the worker

- `e2e` never runs in CI. Do not add it there.
- Prompt for one wait at a time; do not sleep in timers while a long run goes.
