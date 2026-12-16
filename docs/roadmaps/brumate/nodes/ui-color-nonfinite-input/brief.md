---
id: ui-color-nonfinite-input
title: Color parsing rejects non-finite numbers
status: done
spent: 60000
priority: could
type: fix
story: 
early: false
outline: false
milestone: 0.10.1
target: release/0.10.1
ship: auto
land: direct
from:
size: S
risk: low
spike: false
hypothesis:
verify: pnpm --filter @brumate/ui test
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/ui/src/color.ts
shared: []
reserves: []
provides: []
depends_on: []
---

# Color parsing rejects non-finite numbers

## Goal

`tryParseColor` returns `undefined` for a color string with a non-finite number, and `rgbToHsl` gives a finite saturation for any finite color.

## Context

- Inputs: `hsl(1e999, 0%, 0%)` gives a NaN hue; `rgb(0, 0, 6.3e-322)` formatted as `hsla` gives `Infinity%`, which `parseColor` rejects.
- No user path: only the `value` or `color` props set by the developer reach these; the hex field and sliders cannot.
- Fix: reject non-finite numbers in `tryParseColor`; in `rgbToHsl`, a chroma below a small epsilon gives saturation 0.
- Found by invariants-ui (2026-12-16), confirmed by a fresh review. Prove the bug first: the `it.fails` test fails as plain `it` on `feat/invariants`; record command, commit and result in `log.md`.
- `@brumate/ui` is MIT: do not name or claim to port other component libraries.

## Acceptance

- [ ] The two `it.fails` tests for these inputs in `color.test.ts` are passing `it` tests.
- [ ] `pnpm --filter @brumate/ui test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
- [ ] A patch changeset for `@brumate/ui`.

## Patch 0.10.1

Moved from the invariants story to the 0.10.1 patch on 2026-12-16 (the maintainer). This section overrides the parts above that point at `feat/invariants`:

- Branch from `origin/release/0.10.1`, which is `main` (0.10.0). The property harness, fast-check and the `it.fails` pin are only on `feat/invariants`. Do not port them.
- Prove the bug on `release/0.10.1` first, with a plain example test of the smallest input above, in the existing test file of the module. It fails before the fix and passes after. Record command, commit and result in `log.md`. If it does not fail on the base, stop and report: the node goes back to 0.11.0.
- The acceptance item that turns the pin into a plain `it` moves to the orchestrator. It flips the pin when `main` is merged into `feat/invariants` after the release.
- The changeset is a patch. A fix that needs new API or breaks code that compiled before is a minor: stop and report.
