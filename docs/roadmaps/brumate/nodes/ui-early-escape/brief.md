---
id: ui-early-escape
title: Escape closes an overlay from the moment it shows
status: done
spent: 383752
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
risk: low
spike: false
hypothesis:
verify: pnpm --filter @brumate/ui test tooltip preview
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-26
owns:
  - packages/ui/src/Tooltip.brm
  - packages/ui/src/tooltip.ts
  - packages/ui/src/Preview*.brm
  - packages/ui/src/preview.ts
  - packages/ui/src/Popover.brm
  - packages/ui/src/overlay.ts
  - packages/ui/test/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on: []
---

# Escape closes an overlay from the moment it shows

## Goal

Escape closes a tooltip as soon as the tooltip is in the page. No key press is lost while it is being placed.

## Context

- Found by the e2e suite `website` in Chromium 111, step "/ui: the overlays open, save, close and give focus back" ("Escape left the tooltip"), on 2026-12-26: 2 of 3 finished runs failed. It is in every browser and on `main`.
- Cause: `show()` in `packages/ui/src/Tooltip.brm` sets `mounted`, waits for `nextFrame()`, and only then adds the `keydown` listener for Escape. A recorded log of the events shows Escape after the tooltip entered the page and 6 to 22 ms before the listener was added. The tooltip then stays until focus moves. With the key sequence of that e2e step, it stayed in 3 of 12 runs in Chrome 159 and in 2 of 12 in Chromium 111.
- `test/tooltip.test.ts` waits a frame before Escape because of this ("starts to listen for Escape a frame after it shows").
- Other overlays also add listeners after they show. Check each one that Escape closes: previews (`preview.ts`), and popovers, dialogs and menus (`overlay.ts`).

## Acceptance

- [ ] Escape right after the tooltip enters the page, before any frame, closes it. The test fails before the change.
- [ ] An Escape that a tooltip handles still leaves the popover or dialog around it open, also in that first frame.
- [ ] No listener stays after the tooltip closes, after it opens and closes within a frame, or after its trigger leaves the page. A test counts them.
- [ ] `outcome.md` says for each other overlay whether it has the same gap. The same gap in one of the owned files is fixed here, with a test.
- [ ] A changeset (patch) for `@brumate/ui`.
