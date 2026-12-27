---
id: browser-floor-vite
title: Make the browser query follow Vite's default build target
status: done
spent: 211264
priority: must
type: chore
story: browser-support
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: S
risk: low
spike: false
hypothesis:
verify: pnpm test:scripts && pnpm check:browsers
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-15
owns:
  - .browserslistrc
  - scripts/check-browsers.ts
  - scripts/browsers.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: browser-compat-check
    kind: hard
    why: changes the query and the script that node added
---

# Make the browser query follow Vite's default build target

## Goal

`.browserslistrc` names the browsers of Vite's default `build.target`, `pnpm check:browsers` checks against them, and a test fails when the two differ, so a Vite major that moves the default cannot leave the query behind unseen.

## Context

- The maintainer, 2026-12-15: brumate supports what Vite targets by default. This replaces `cover 95%, not ie 11`, which browser-compat-check put in `.browserslistrc` on `feat/browser-support`.
- Vite 8.3.4 resolves `baseline-widely-available` to `['chrome111', 'edge111', 'firefox114', 'safari16.4', 'ios16.4']` (`dist/node/chunks/node.js`; the `build.target` doc comment in `index.d.ts` says the same). The constant is not exported. `resolveConfig({}, 'build')` from `vite` is public and gives the resolved `build.target`; use it in the test, not a copy of the list.
- The query becomes `chrome >= 111, edge >= 111, firefox >= 114, safari >= 16.4, ios_saf >= 16.4` or the equivalent. Browsers that Vite does not name (Samsung, Opera, UC) are left out, as Vite leaves them out.
- Re-run `pnpm check:browsers` and write the new frozen list in `outcome.md`. Expected under the new floor: the lookbehind and `toSorted`/`toReversed` drop out; `Symbol.dispose`, `startViewTransition`, `calendar.ariaLabel` (false positive) and `forced-color-adjust` remain for browser-fix-runtime and browser-fix-ui.
- The script has no ignore mechanism. Add one here: a comment on the line before (`// browsers-ignore: <reason>`, and the CSS form), reported with `--files`, and a test for it. The fix nodes use it for false positives and progressive features.
- Read the outcome of browser-compat-check first.

## Acceptance

- [ ] `.browserslistrc` holds the browsers of Vite's default target.
- [ ] A test in `scripts/browsers.test.ts` compares the minimum version per engine of `.browserslistrc` with the resolved `build.target` of the installed Vite and fails on a difference.
- [ ] An ignore comment with a reason hides one site, and a test covers it.
- [ ] `outcome.md` holds the frozen list under the new floor.
- [ ] `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

S: one config file, a small change in the check script, one test.
