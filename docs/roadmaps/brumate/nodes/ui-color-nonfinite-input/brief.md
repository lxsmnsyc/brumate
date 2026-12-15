---
id: ui-color-nonfinite-input
title: Color parsing rejects non-finite numbers
status: todo
priority: could
type: fix
story: invariants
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
verify: pnpm --filter @brumate/ui test property/color
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-16
owns:
  - packages/ui/src/color.ts
  - packages/ui/test/property/color.test.ts
shared: []
reserves: []
provides: []
depends_on:
  - on: invariants-ui
    kind: hard
    why: its it.fails test pins the bug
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
