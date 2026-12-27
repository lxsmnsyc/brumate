---
id: browser-fix-ui
title: Clear the @brumate/ui violations of the browser floor
status: done
spent: 272615
priority: must
type: fix
story: browser-support
early: false
outline: false
milestone: 0.11.0
target:
ship: auto
land: auto
from:
size: S
risk: medium
spike: false
verify: pnpm check:browsers
exclusive: []
fulfilled_by:
gate: false
owns:
  - packages/ui/src/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: browser-floor-vite
    kind: hard
    why: works from the violation list under the new floor
---

# Clear the @brumate/ui violations of the browser floor

## Goal

Rewrite each use of a JS API, syntax or CSS feature in `packages/ui/src` that the check reports as newer than the floor, so `pnpm check:browsers` reports none for `@brumate/ui`.

## Context

- Floor since 2026-12-15: Vite's default `build.target` (Chrome 111, Edge 111, Firefox 114, Safari 16.4); see browser-floor-vite. The lookbehind in `token-field.ts:58` (Safari 16.4) is now inside it and stays.
- Left from the frozen list of browser-compat-check under that floor:
  - `CalendarGrid.brm:52` `calendar.ariaLabel` (Firefox 119): a false positive, `calendar` is the context object of `calendar.ts:75`. Rename the field or mark the line with the script's ignore.
  - `ColorWheelTrack.brm:81` CSS `forced-color-adjust` (no Safari): progressive, it matters only in forced-colors mode. Mark it as allowed with a reason.
- The ignore syntax is in the header of `scripts/check-browsers.ts`: `// browsers-ignore: <reason>` or `/* browsers-ignore: <reason> */`, alone on the line before the site. A minifier removes it, so a site in built output is still reported; rename `ariaLabel` rather than ignore it if the rename stays small.
- The HTML `popover` attribute and `showPopover` are not used. The `Popover`, `PopoverGroup` and `PreviewTrigger` components position their own layer in script, so no fallback, polyfill (`@oddbird/popover-polyfill` 0.7.3, BSD-3-Clause) or rewrite is needed. Do not add one.
- `checkVisibility` (`overlay.ts:36`) is guarded. `inert` is used as an attribute (Chrome 102, Safari 15.5, Firefox 112), inside the floor. The `moveBefore` hits in `data.brm.ts` are an unrelated local function.
- UI CSS (16 `<style>` blocks) has no feature past the floor at this commit. Re-check after the compat check lands, since it checks CSS too.
- `@brumate/ui` is MIT. Do not name other component libraries in code or docs.
- Tests in `packages/ui` are load-sensitive. Do not loop suites to chase a flake.

## Acceptance

- [ ] `pnpm check:browsers` reports no violation under `packages/ui/src`.
- [ ] `pnpm --filter @brumate/ui test` and `pnpm lint && pnpm format:check && pnpm typecheck` pass.

## Sizing

Few violations. Risk medium: ui tests run in happy-dom and miss the real engines, so the old-engine node confirms it.

## Notes for the worker

- Match behavior exactly. The regex has the same result for all inputs the tests cover.
