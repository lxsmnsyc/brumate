---
id: browser-support
title: Brumate runs in the browsers of Vite's default build target
status: active
priority: must
type: story
outline: false
milestone: 0.11.0
target:
from:
size: L
spike: false
verify:
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-06
owns: []
shared: []
reserves: []
provides: []
depends_on: []
---

# Brumate runs in 95% of browsers

## Goal

Brumate and @brumate/ui work in the browsers of Vite's default `build.target` (the maintainer, 2026-12-15). With Vite 8 that is `baseline-widely-available` on 2026-01-01: Chrome 111, Edge 111, Firefox 114, Safari and iOS 16.4. The floor moves when brumate moves to a new Vite major.

## Context

- 2026-12-15: the maintainer replaced the first query, `cover 95%, not ie 11` (2026-12-06), with Vite's default, as Next.js (Chrome 111, Firefox 111, Safari 16.4) and Angular (Baseline Widely Available) do. The old query reached iOS 15.6 (0.17% of users), below Vite's own default, so every app would have needed a lowered build target.
- On 2026-12-09 the oldest browsers of the old query were Chrome 103, Firefox 115, Safari and iOS 15.6, Samsung 29, UC 15.5 and QQ 14.9 (unchanged from 2026-12-06; `npx browserslist` with caniuse-lite).
- A survey at commit 55b519eb found few violations. The 39 uses of `popover` in ui are the `Popover` component, not the HTML `popover` attribute: no `showPopover`, `popover=` or `:popover-open` exists, so no fallback or polyfill is planned. `requestIdleCallback`, `startViewTransition` and `checkVisibility` are guarded. `Array.prototype.at`, `Object.hasOwn` and `replaceAll` are inside the floor. No Set methods are used in the browser. Violations: `toSorted`/`toReversed` in the devtools panel (6 uses, Chrome 110, dev only) and one regex lookbehind in `packages/ui/src/token-field.ts` (Safari 16.4). UI CSS has no feature past the floor.
- Under the new floor the lookbehind and `toSorted`/`toReversed` are inside it, and the plugin needs no `build.target`: Vite's default already is the floor, so browser-build-target is dropped. Four sites of the frozen list remain (`Symbol.dispose`, `startViewTransition`, a false positive on `calendar.ariaLabel`, `forced-color-adjust`); the fix nodes guard or mark them.
- Playwright ships only current engines. Old Chrome and Firefox run through downloaded builds; Safari 16.4 cannot run locally, and the maintainer chose to skip Safari runs (2026-12-15, `questions.md`): the lint is the only Safari check.

## Children

- browser-compat-check (M, done): query in `.browserslistrc`, `pnpm check:browsers`, frozen list of violations.
- browser-floor-vite (S): `.browserslistrc` follows Vite's default target, a test fails when they differ, and the check gets an ignore comment.
- browser-fix-runtime (S) and browser-fix-ui (S): guard or mark the four sites left. Parallel.
- browser-old-engines (M): e2e in Chrome 111 and Firefox 114 (best effort).
- browser-docs (S): the supported browsers page, CI step.
- Dropped 2026-12-15: browser-build-target.

## Acceptance

- [ ] Every child is done.
- [ ] `pnpm check:browsers` reports no violation in shipped client code, built output or `@brumate/ui` CSS.
- [ ] The browser query of `pnpm check:browsers` equals the target of Vite's resolved build config, and the plugin sets no `build.target`.
- [ ] `pnpm e2e` passes in Chrome 111, or the closest build that runs.
- [ ] `website/docs/browsers.md` states that the floor is Vite's default, the versions, and what is covered by tests.
- [ ] `pnpm test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass on the story branch.
