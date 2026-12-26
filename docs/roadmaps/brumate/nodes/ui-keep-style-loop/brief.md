---
id: ui-keep-style-loop
title: Overlays do not freeze the page in Chrome 111
status: done
spent: 255882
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
hypothesis:
verify: pnpm --filter @brumate/ui test position
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/ui/src/position.ts
  - packages/ui/test/position.test.ts
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: browser-fix-ui
    kind: hard
    why: same package, on the same story branch
---

# Overlays do not freeze the page in Chrome 111

## Goal

Opening an overlay of `@brumate/ui` never puts the page in an endless loop, in any browser of the floor.

## Context

- Found by browser-old-engines (2026-12-26) in Chromium 111.0.5563.0. `keepStyle` (`packages/ui/src/position.ts:257`) observes the `style` attribute and sets each property again when the value it reads back differs from the value it wrote. Chromium 111 reads `--x: 123.45678901px` back as `123.457px`, and setting the same value again makes a new mutation record, so the observer runs forever and the tab hangs. Popover, PopoverGroup, Tooltip, PreviewTrigger, Menu, the context menu, ComboBox, DatePicker and DateRangePicker hang when a measured size has more than 6 digits.
- Failing case: open `examples/ui`, focus `.settings-trigger`, press Enter.
- Possible fix, not tried: after `setProperty`, keep the value that the style reads back. Compare read values with read values, never with the written text. Do not fix it by rounding alone: another engine can rewrite a value in another way. A value that the engine refuses reads back as an empty string and must not loop either.
- The behavior of `keepStyle` stays: a new `style` attribute that drops or changes a kept property gets the kept value back.
- Look for the same pattern elsewhere in `packages/ui/src` and `packages/brumate/src/runtime` (a style or attribute read back and compared inside an observer), and list what you find.
- The old browser is in `~/.cache/brumate-browsers/chromium/mac_arm-1097594`. The option `pnpm e2e --chrome 111` is on the branch `chore/browser-old-engines` (85cc751b), not on the target yet.

## Acceptance

- [ ] A unit test with a style that rewrites values as Chromium 111 does fails on the base (with a bound, not a hang) and passes on the branch. A second one covers a refused value.
- [ ] In Chromium 111 the `ui` suite passes every overlay step. The step with the `ContextMenu` key may fail there, since Playwright's key fires no `contextmenu` event in 111. `outcome.md` lists the result of each step.
- [ ] `pnpm e2e --only ui` passes in the current Chrome.
- [ ] A patch changeset for `@brumate/ui`.
- [ ] `pnpm --filter @brumate/ui test`, `pnpm lint`, `pnpm format:check` and `pnpm typecheck` pass.
