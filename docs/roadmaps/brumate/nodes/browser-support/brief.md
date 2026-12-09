---
id: browser-support
title: Brumate runs in 95% of browsers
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

Brumate and @brumate/ui work in the browsers of the browserslist query `cover 95%, not ie 11` (the maintainer, 2026-12-06). IE 11 is left out: it has no ES modules or Proxy.

## Context

- On 2026-12-09 the oldest browsers of that query were Chrome 103, Firefox 115, Safari and iOS 15.6, Samsung 29, UC 15.5 and QQ 14.9 (unchanged from 2026-12-06; `npx browserslist` with caniuse-lite).
- A survey at commit 55b519eb found few violations. The 39 uses of `popover` in ui are the `Popover` component, not the HTML `popover` attribute: no `showPopover`, `popover=` or `:popover-open` exists, so no fallback or polyfill is planned. `requestIdleCallback`, `startViewTransition` and `checkVisibility` are guarded. `Array.prototype.at`, `Object.hasOwn` and `replaceAll` are inside the floor. No Set methods are used in the browser. Violations: `toSorted`/`toReversed` in the devtools panel (6 uses, Chrome 110, dev only) and one regex lookbehind in `packages/ui/src/token-field.ts` (Safari 16.4). UI CSS has no feature past the floor.
- The build is the gap: the Vite plugin sets no `build.target`, so Vite's default applies, which is newer than Safari 15.6. The lint only sees source, so it also needs a check on built output.
- Playwright ships only current engines. Old Chrome and Firefox ESR run through downloaded builds; Safari 15.6 cannot run locally (see `questions.md`).

## Children

- browser-compat-check (M): query in `.browserslistrc`, `pnpm check:browsers`, frozen list of violations.
- browser-build-target (M): the plugin sets the client build target from the query.
- browser-fix-runtime (S) and browser-fix-ui (S): clear the listed violations. Parallel.
- browser-old-engines (M): e2e in Chrome 103 and Firefox 115 (best effort).
- browser-docs (S): the supported browsers page, CI step, changeset.

## Acceptance

- [ ] Every child is done.
- [ ] `pnpm check:browsers` reports no violation in shipped client code, built output or `@brumate/ui` CSS.
- [ ] The client build targets the query by default, and the gzip size of `todos` is within 0.3 kB of the baseline in [docs/performance.md](../../../../performance.md) (or the cost is listed).
- [ ] `pnpm e2e` passes in the oldest Chrome build of the floor.
- [ ] `website/docs/browsers.md` states the query, the floor and what is covered by tests.
- [ ] `pnpm test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass on the story branch.
