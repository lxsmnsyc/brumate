---
id: browser-fix-ui
title: Clear the @brumate/ui violations of the browser floor
status: todo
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
  - packages/ui/test/token-field.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: browser-compat-check
    kind: hard
    why: works from the violation list in its outcome
---

# Clear the @brumate/ui violations of the browser floor

## Goal

Rewrite each use of a JS API, syntax or CSS feature in `packages/ui/src` that the check reports as newer than the floor, so `pnpm check:browsers` reports none for `@brumate/ui`.

## Context

- Known at commit 55b519eb: one regex lookbehind, `(?<=^|\s)` in `packages/ui/src/token-field.ts:58` (Safari 16.4). Replace it with a capture group for the leading space or a manual scan, and keep the behavior of the token matcher.
- The HTML `popover` attribute and `showPopover` are not used. The `Popover`, `PopoverGroup` and `PreviewTrigger` components position their own layer in script, so no fallback, polyfill (`@oddbird/popover-polyfill` 0.7.3, BSD-3-Clause) or rewrite is needed. Do not add one.
- `checkVisibility` (`overlay.ts:36`) is guarded. `inert` is used as an attribute (Chrome 102, Safari 15.5, Firefox 112), inside the floor. The `moveBefore` hits in `data.brm.ts` are an unrelated local function.
- UI CSS (16 `<style>` blocks) has no feature past the floor at this commit. Re-check after the compat check lands, since it checks CSS too.
- `@brumate/ui` is MIT. Do not name other component libraries in code or docs.
- Tests in `packages/ui` are load-sensitive. Do not loop suites to chase a flake.

## Acceptance

- [ ] `pnpm check:browsers` reports no violation under `packages/ui/src`.
- [ ] A test of the token field matcher covers a token at the start of the text, after a space, and not inside a word, and passes before and after the change.
- [ ] `pnpm --filter @brumate/ui test` and `pnpm lint && pnpm format:check && pnpm typecheck` pass.
- [ ] A `.changeset/` file for `@brumate/ui` (patch) when behavior in Safari 15 changes.

## Sizing

Few violations. Risk medium: ui tests run in happy-dom and miss the real engines, so the old-engine node confirms it.

## Notes for the worker

- Match behavior exactly. The regex has the same result for all inputs the tests cover.
