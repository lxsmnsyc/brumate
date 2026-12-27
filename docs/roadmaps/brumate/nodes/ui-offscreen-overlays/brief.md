---
id: ui-offscreen-overlays
title: Two open overlays in an offscreen body work after it shows again
status: done
spent: 249513
priority: should
type: fix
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
verify: pnpm --filter @brumate/ui test overlay
exclusive: []
fulfilled_by:
gate: false
added: 2026-12-27
owns:
  - packages/ui/src/overlay.ts
  - packages/ui/src/ModalOverlay.brm
  - packages/ui/src/Popover.brm
  - packages/ui/test/**
  - .changeset/**
shared: []
reserves: []
provides: []
depends_on:
  - on: browser-support
    kind: hard
    why: ui-early-escape changes the same functions
---

# Two open overlays in an offscreen body work after it shows again

## Goal

When an `#offscreen` body with two open overlays hides and shows again, the top overlay takes focus and Escape closes it, as after the page load.

## Context

- Found by `ui-early-escape`. Seen in Chrome 159 on 2026-12-27 with its fixture `overlay-queue.brm` (two `ModalOverlay` with `isOpen` in one `#offscreen`). On load, the second dialog has focus and the first is `inert`. After a hide and show, both dialogs are `inert`, focus is on `<body>`, and Escape closes neither. The page behind is `inert` too, so the user has to reload.
- In happy-dom the sources before `ui-early-escape` do the same.
- The cause is not proven. The header of `overlay.ts` says that overlays which open on load wait for each other, so that neither marks the other `inert` while it opens. Start by looking at whether the two still wait for each other when the body shows again.

## Acceptance

- [ ] `outcome.md` names the cause, with proof.
- [ ] A test hides and shows a body with two modals, and one with a modal and a popover. The top one is usable, Escape closes it and then the other, and nothing stays `inert`. It fails before the fix.
- [ ] The same steps work in a real browser.
- [ ] A changeset (patch) for `@brumate/ui`.
